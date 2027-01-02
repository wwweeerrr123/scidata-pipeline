"""读写层：统一 CSV / JSONL / 可选 Parquet / 可选科研格式 HDF5、NetCDF，并支持分块迭代。

设计原则：
- 格式由文件后缀决定，不额外发明配置项；
- `chunksize=None` 时返回单个完整 DataFrame，语义与直接读一致；
- Parquet、HDF5、NetCDF 是可选依赖，没装对应库时给出清晰、可操作的安装提示，
  而不是抛一个难懂的 ImportError；默认安装只包含 pandas / numpy / PyYAML。
"""

from __future__ import annotations

import importlib
import json
import re
from pathlib import Path
from typing import Any, Iterator, List, Optional

import numpy as np
import pandas as pd

SUPPORTED_SUFFIXES = (
    ".csv",
    ".jsonl",
    ".ndjson",
    ".json",
    ".parquet",
    ".h5",
    ".hdf5",
    ".nc",
    ".nc4",
    ".netcdf",
)

# 可选格式 -> 额外依赖组（与 pyproject.toml 的 optional-dependencies 对齐）
OPTIONAL_FORMAT_EXTRAS = {
    "parquet": ("parquet", "pyarrow"),
    "hdf5": ("hdf5", "h5py"),
    "netcdf": ("netcdf", "xarray + netCDF4"),
}


def detect_format(path: Path) -> str:
    suffix = path.suffix.lower()
    if suffix == ".csv":
        return "csv"
    if suffix in (".jsonl", ".ndjson"):
        return "jsonl"
    if suffix == ".json":
        return "json"
    if suffix == ".parquet":
        return "parquet"
    if suffix in (".h5", ".hdf5"):
        return "hdf5"
    if suffix in (".nc", ".nc4", ".netcdf"):
        return "netcdf"
    raise ValueError(f"不支持的文件格式: {path.suffix}，可选 {', '.join(SUPPORTED_SUFFIXES)}")


def _optional_import(module: str, label: str, extra: str, action: str) -> Any:
    try:
        return importlib.import_module(module)
    except ImportError as exc:
        raise ImportError(
            f"{action} {label} 需要额外依赖 {module}，请执行: pip install 'scidata-pipeline[{extra}]'"
        ) from exc


def _require_h5py(action: str) -> Any:
    return _optional_import("h5py", "HDF5 文件", "hdf5", action)


def _require_xarray(action: str) -> Any:
    xr = _optional_import("xarray", "NetCDF 文件", "netcdf", action)
    _optional_import("netCDF4", "NetCDF 文件", "netcdf", action)
    return xr


def _chunk_frame(frame: pd.DataFrame, chunksize: Optional[int]) -> Any:
    if chunksize:
        step = int(chunksize)
        return (frame.iloc[i : i + step] for i in range(0, len(frame), step))
    return frame


def _decode_array(values: Any) -> List[Any]:
    """把 h5py 读出的 bytes / numpy bytes 列解码成 Python 字符串列表。"""
    out: List[Any] = []
    for item in list(values):
        if isinstance(item, (bytes, bytearray, np.bytes_)):
            out.append(bytes(item).decode("utf-8", errors="replace"))
        else:
            out.append(item)
    return out


def _hdf5_root_frame(handle: Any) -> pd.DataFrame:
    h5py = _require_h5py("读取")
    datasets: List[Any] = []

    def collect(name: str, obj: Any) -> None:
        if isinstance(obj, h5py.Dataset):
            datasets.append((name, obj))

    if "data" in handle and isinstance(handle["data"], h5py.Dataset):
        return _hdf5_dataset_frame(handle["data"])
    handle.visititems(collect)
    if not datasets:
        raise ValueError("HDF5 文件中没有可读数据集（支持 1D 列集合、2D 矩阵或 compound 数据集）")

    # 常见表格约定：根/组下多个 1D 数据集同长度，每个数据集是一列。
    if all(ds.ndim == 1 for _, ds in datasets) and len({ds.shape[0] for _, ds in datasets}) == 1:
        columns: List[str] = []
        arrays: List[List[Any]] = []
        for name, ds in datasets:
            leaf = name.split("/")[-1]
            columns.append(leaf)
            arrays.append(_decode_array(ds[()]))
        attr_cols = handle.attrs.get("scidata_columns")
        if isinstance(attr_cols, (str, bytes)):
            try:
                parsed = json.loads(attr_cols.decode("utf-8") if isinstance(attr_cols, bytes) else attr_cols)
            except ValueError:
                parsed = None
            if isinstance(parsed, list) and sorted(str(c) for c in parsed) == sorted(columns):
                order = {leaf: idx for idx, leaf in enumerate(columns)}
                columns = [str(c) for c in parsed]
                arrays = [arrays[order[c]] for c in columns]
        return pd.DataFrame(dict(zip(columns, arrays)))

    for preferred in ("data", "table"):
        for name, ds in datasets:
            if name.split("/")[-1] == preferred and (ds.ndim in (1, 2) or ds.dtype.names):
                return _hdf5_dataset_frame(ds)
    if len(datasets) == 1:
        return _hdf5_dataset_frame(datasets[0][1])
    for _, ds in datasets:
        if ds.ndim == 2 or ds.dtype.names:
            return _hdf5_dataset_frame(ds)
    raise ValueError(
        "HDF5 文件包含多个长度/维度不一致的数据集，无法自动拼表；"
        "请把目标表格放在名为 data 的数据集中"
    )


def _hdf5_dataset_frame(dataset: Any) -> pd.DataFrame:
    names = dataset.dtype.names
    if names:
        record = np.asarray(dataset[()])
        return pd.DataFrame({str(name): _decode_array(record[name]) for name in names})
    values = np.asarray(dataset[()])
    if dataset.ndim == 1:
        leaf = str(dataset.name).split("/")[-1] or "value"
        return pd.DataFrame({leaf: _decode_array(values)})
    if dataset.ndim == 2:
        columns_attr = dataset.attrs.get("columns")
        columns: Optional[List[str]] = None
        if columns_attr is not None and not isinstance(columns_attr, (str, bytes)):
            try:
                if len(list(columns_attr)) == values.shape[1]:
                    columns = [str(c) for c in list(columns_attr)]
            except TypeError:
                columns = None
        elif isinstance(columns_attr, (str, bytes)):
            try:
                parsed = json.loads(columns_attr.decode("utf-8") if isinstance(columns_attr, bytes) else columns_attr)
                if isinstance(parsed, list) and len(parsed) == values.shape[1]:
                    columns = [str(c) for c in parsed]
            except ValueError:
                columns = None
        if columns is None or len(columns) != values.shape[1]:
            columns = [f"col_{idx}" for idx in range(values.shape[1])]
        return pd.DataFrame({name: _decode_array(values[:, idx]) for idx, name in enumerate(columns)})
    raise ValueError(f"HDF5 数据集仅支持 1D / 2D / compound 表格，当前维度为 {dataset.ndim}")


def _read_hdf5(path: Path) -> pd.DataFrame:
    h5py = _require_h5py("读取")
    with h5py.File(path, "r") as handle:
        return _hdf5_root_frame(handle)


def _read_netcdf(path: Path) -> pd.DataFrame:
    xr = _require_xarray("读取")
    try:
        with xr.open_dataset(path) as dataset:
            if not dataset.data_vars:
                raise ValueError("NetCDF 文件中没有可读的数据变量")
            frame = dataset.to_dataframe().reset_index()
            fmt = str(dataset.attrs.get("scidata_pipeline_format") or "")
            row_dim = str(dataset.attrs.get("scidata_row_dim") or "")
            if fmt == "table/v1" and row_dim and row_dim in frame.columns:
                frame = frame.drop(columns=[row_dim])
            columns_json = dataset.attrs.get("scidata_columns")
            variables_json = dataset.attrs.get("scidata_var_names")
            if isinstance(columns_json, str) and isinstance(variables_json, str):
                try:
                    columns = json.loads(columns_json)
                    variables = json.loads(variables_json)
                except ValueError:
                    columns, variables = None, None
                if (
                    isinstance(columns, list)
                    and isinstance(variables, list)
                    and len(columns) == len(variables)
                    and all(var in frame.columns for var in variables)
                ):
                    frame = frame.rename(columns=dict(zip(variables, columns)))
            return frame
    except ImportError as exc:
        raise ImportError(
            "读取 NetCDF 文件需要额外依赖 xarray + netCDF4，请执行: "
            "pip install 'scidata-pipeline[netcdf]'"
        ) from exc


def read_table(path: Path, chunksize: Optional[int] = None) -> "pd.DataFrame | Iterator[pd.DataFrame]":
    """按后缀读取数据；`chunksize` 给定时返回 DataFrame 迭代器。"""
    if not path.is_file():
        raise FileNotFoundError(f"输入数据不存在: {path}")
    fmt = detect_format(path)

    if fmt == "csv":
        if chunksize:
            return pd.read_csv(path, chunksize=int(chunksize))
        return pd.read_csv(path)

    if fmt == "jsonl":
        if chunksize:
            return pd.read_json(path, lines=True, chunksize=int(chunksize))
        return pd.read_json(path, lines=True)

    if fmt == "json":
        # 兼容两种写法：记录数组，或 {"records": [...]} 包装
        payload = json.loads(Path(path).read_text(encoding="utf-8"))
        if isinstance(payload, dict):
            records = payload.get("records", [])
        else:
            records = payload
        return pd.DataFrame(records)

    if fmt == "parquet":
        try:
            import pyarrow  # noqa: F401
        except ImportError as exc:  # pragma: no cover - 依赖缺失分支
            raise ImportError(
                "读取 Parquet 需要额外依赖，请执行: pip install 'scidata-pipeline[parquet]'"
            ) from exc
        frame = pd.read_parquet(path)
        if chunksize:
            # Parquet 本身按 row-group 存储，这里退化为按行切片，语义与 CSV 分块一致
            return _chunk_frame(frame, chunksize)
        return frame

    if fmt == "hdf5":
        frame = _read_hdf5(path)
        return _chunk_frame(frame, chunksize) if chunksize else frame

    if fmt == "netcdf":
        frame = _read_netcdf(path)
        return _chunk_frame(frame, chunksize) if chunksize else frame

    raise ValueError(f"不支持的格式: {fmt}")  # pragma: no cover


def _safe_hdf5_name(raw: str, used: set[str]) -> str:
    base = raw.replace("/", "_") or "column"
    name = base
    suffix = 2
    while name in used:
        name = f"{base}_{suffix}"
        suffix += 1
    used.add(name)
    return name


def _write_hdf5(frame: pd.DataFrame, path: Path) -> None:
    h5py = _require_h5py("写出")
    with h5py.File(path, "w") as handle:
        handle.attrs["scidata_pipeline_format"] = "table/v1"
        handle.attrs["scidata_columns"] = json.dumps([str(c) for c in frame.columns], ensure_ascii=False)
        used: set[str] = set()
        for col in frame.columns:
            name = _safe_hdf5_name(str(col), used)
            series = frame[col]
            if pd.api.types.is_bool_dtype(series) and not series.isna().any():
                data: Any = series.to_numpy(dtype=bool)
            elif pd.api.types.is_numeric_dtype(series):
                data = pd.to_numeric(series, errors="coerce").to_numpy(dtype=float)
            elif pd.api.types.is_datetime64_any_dtype(series):
                data = series.astype(str).to_numpy()
            else:
                data = series.astype("string").fillna("").astype(str).to_numpy()
            handle.create_dataset(name, data=data)


def _safe_netcdf_var(raw: str, index: int, used: set[str]) -> str:
    base = re.sub(r"[^0-9A-Za-z_]", "_", raw) or f"col_{index}"
    if base[0].isdigit():
        base = f"c_{base}"
    name = base
    suffix = 2
    while name in used:
        name = f"{base}_{suffix}"
        suffix += 1
    used.add(name)
    return name


def _write_netcdf(frame: pd.DataFrame, path: Path) -> None:
    xr = _require_xarray("写出")
    row_dim = "scidata_row"
    variables: dict[str, Any] = {}
    var_names: List[str] = []
    used: set[str] = set()
    for index, col in enumerate(frame.columns):
        name = _safe_netcdf_var(str(col), index, used)
        var_names.append(name)
        series = frame[col]
        if pd.api.types.is_bool_dtype(series) and not series.isna().any():
            values: Any = series.to_numpy(dtype=bool)
        elif pd.api.types.is_numeric_dtype(series):
            values = pd.to_numeric(series, errors="coerce").to_numpy(dtype=float)
        else:
            values = series.astype("string").fillna("").astype(str).to_numpy(dtype=object)
        variables[name] = (row_dim, values)
    dataset = xr.Dataset(
        variables,
        coords={row_dim: np.arange(len(frame), dtype=int)},
        attrs={
            "scidata_pipeline_format": "table/v1",
            "scidata_row_dim": row_dim,
            "scidata_columns": json.dumps([str(c) for c in frame.columns], ensure_ascii=False),
            "scidata_var_names": json.dumps(var_names),
        },
    )
    try:
        dataset.to_netcdf(path)
    except (ImportError, ModuleNotFoundError, ValueError) as exc:
        if isinstance(exc, ImportError) or "netCDF4" in str(exc) or "engine" in str(exc):
            raise ImportError(
                "写出 NetCDF 文件需要额外依赖 xarray + netCDF4，请执行: "
                "pip install 'scidata-pipeline[netcdf]'"
            ) from exc
        raise


def write_table(df: pd.DataFrame, path: Path) -> None:
    """写出明细数据，格式同样由后缀决定（默认示例用 CSV）。"""
    path.parent.mkdir(parents=True, exist_ok=True)
    fmt = detect_format(path)
    if fmt == "csv":
        df.to_csv(path, index=False, encoding="utf-8")
    elif fmt in ("jsonl", "json"):
        df.to_json(path, orient="records", lines=fmt == "jsonl", force_ascii=False)
    elif fmt == "parquet":
        try:
            df.to_parquet(path, index=False)
        except ImportError as exc:  # pragma: no cover
            raise ImportError(
                "写出 Parquet 需要额外依赖，请执行: pip install 'scidata-pipeline[parquet]'"
            ) from exc
    elif fmt == "hdf5":
        _write_hdf5(df, path)
    elif fmt == "netcdf":
        _write_netcdf(df, path)


def write_json(payload: object, path: Path) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
