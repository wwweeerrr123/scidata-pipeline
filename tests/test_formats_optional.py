"""v1.1.0 可选科研格式（HDF5 / NetCDF）适配测试。

默认依赖不包含 h5py / xarray / netCDF4：缺依赖时必须给出可操作的 extras 安装提示；
装了对应 extras 的环境则执行真实读写往返测试。
"""

from __future__ import annotations

import importlib.util
import io
import tempfile
import unittest
from contextlib import redirect_stderr, redirect_stdout
from pathlib import Path
from unittest import mock

import pandas as pd

from scidata_pipeline import cli
from scidata_pipeline import io as sio
from scidata_pipeline.io import SUPPORTED_SUFFIXES, detect_format, read_table, write_table

HAS_H5PY = importlib.util.find_spec("h5py") is not None
HAS_NETCDF = (
    importlib.util.find_spec("xarray") is not None
    and importlib.util.find_spec("netCDF4") is not None
)


class FormatDetectionTestCase(unittest.TestCase):
    def test_optional_suffixes_detected(self) -> None:
        self.assertEqual(detect_format(Path("a.h5")), "hdf5")
        self.assertEqual(detect_format(Path("a.HDF5")), "hdf5")
        self.assertEqual(detect_format(Path("a.nc")), "netcdf")
        self.assertEqual(detect_format(Path("a.nc4")), "netcdf")
        self.assertEqual(detect_format(Path("a.netcdf")), "netcdf")
        # 既有格式保持不变
        self.assertEqual(detect_format(Path("a.csv")), "csv")
        self.assertEqual(detect_format(Path("a.jsonl")), "jsonl")
        self.assertEqual(detect_format(Path("a.json")), "json")
        self.assertEqual(detect_format(Path("a.parquet")), "parquet")
        self.assertIn(".h5", SUPPORTED_SUFFIXES)
        self.assertIn(".nc", SUPPORTED_SUFFIXES)
        with self.assertRaises(ValueError):
            detect_format(Path("a.xlsx"))

    def test_optional_extras_declared_only_as_extras(self) -> None:
        """重依赖只出现在 extras，不进入默认依赖列表。"""
        try:
            import tomllib
        except ModuleNotFoundError:  # Python 3.9/3.10：tomli 随 dev 依赖（mypy/coverage[toml]）安装
            import tomli as tomllib  # type: ignore[no-redef,import-not-found]

        root = Path(__file__).resolve().parents[1]
        data = tomllib.loads((root / "pyproject.toml").read_text(encoding="utf-8"))
        deps = " ".join(data["project"]["dependencies"]).lower()
        for heavy in ("h5py", "xarray", "netcdf4", "pyarrow"):
            self.assertNotIn(heavy, deps)
        extras = {k.lower(): v for k, v in data["project"]["optional-dependencies"].items()}
        self.assertTrue(any("h5py" in dep for dep in extras["hdf5"]))
        netcdf_deps = " ".join(extras["netcdf"]).lower()
        self.assertIn("xarray", netcdf_deps)
        self.assertIn("netcdf4", netcdf_deps)
        self.assertTrue(any("h5py" in dep for dep in extras["science"]))


class MissingDependencyTestCase(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        self.tmp = Path(self._tmp.name)

    def tearDown(self) -> None:
        self._tmp.cleanup()

    def test_hdf5_missing_dependency_message_and_graceful_cli(self) -> None:
        path = self.tmp / "data.h5"
        path.write_bytes(b"not-a-real-hdf5")
        real_import = sio.importlib.import_module

        def fake_import(name: str, *args: object, **kwargs: object) -> object:
            if name == "h5py":
                raise ImportError("No module named 'h5py'")
            return real_import(name, *args, **kwargs)  # type: ignore[arg-type]

        with mock.patch.object(sio.importlib, "import_module", side_effect=fake_import):
            with self.assertRaises(ImportError) as ctx:
                read_table(path)
            self.assertIn("pip install 'scidata-pipeline[hdf5]'", str(ctx.exception))
            with self.assertRaises(ImportError) as ctx_w:
                write_table(pd.DataFrame({"value": [1.0]}), path)
            self.assertIn("pip install 'scidata-pipeline[hdf5]'", str(ctx_w.exception))

        # CLI 对 ImportError 做友好提示，不抛 traceback
        cfg = self.tmp / "h5.yaml"
        cfg.write_text(
            f"input: {path}\nvalue_columns: [value]\noutput_cleaned: {self.tmp / 'out.csv'}\n"
            f"output_summary: {self.tmp / 'summary.json'}\n",
            encoding="utf-8",
        )
        buffer = io.StringIO()
        errors = io.StringIO()
        with mock.patch.object(sio.importlib, "import_module", side_effect=fake_import):
            with redirect_stdout(buffer), redirect_stderr(errors):
                code = cli.main(["clean", "--config", str(cfg)])
        self.assertEqual(code, 1)
        self.assertIn("pip install 'scidata-pipeline[hdf5]'", buffer.getvalue() + errors.getvalue())

    def test_netcdf_missing_dependency_message(self) -> None:
        path = self.tmp / "data.nc"
        path.write_bytes(b"not-a-real-netcdf")
        real_import = sio.importlib.import_module

        def fake_import(name: str, *args: object, **kwargs: object) -> object:
            if name in ("xarray", "netCDF4"):
                raise ImportError(f"No module named '{name}'")
            return real_import(name, *args, **kwargs)  # type: ignore[arg-type]

        with mock.patch.object(sio.importlib, "import_module", side_effect=fake_import):
            with self.assertRaises(ImportError) as ctx:
                read_table(path)
            self.assertIn("pip install 'scidata-pipeline[netcdf]'", str(ctx.exception))
            with self.assertRaises(ImportError) as ctx_w:
                write_table(pd.DataFrame({"value": [1.0]}), path)
            self.assertIn("pip install 'scidata-pipeline[netcdf]'", str(ctx_w.exception))


@unittest.skipUnless(HAS_H5PY, "需要安装可选依赖: pip install 'scidata-pipeline[hdf5]'")
class Hdf5RoundTripTestCase(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        self.tmp = Path(self._tmp.name)

    def tearDown(self) -> None:
        self._tmp.cleanup()

    def test_hdf5_roundtrip_and_chunked_read(self) -> None:
        frame = pd.DataFrame(
            {
                "sim_id": ["S01", "S01", "S02", "S02"],
                "step": [1, 2, 1, 2],
                "value": [1.5, float("nan"), 3.25, 4.0],
                "cost_ms": [100.0, 120.5, 98.0, 101.0],
            }
        )
        path = self.tmp / "table.h5"
        write_table(frame, path)
        restored = read_table(path)
        self.assertIsInstance(restored, pd.DataFrame)
        self.assertEqual(list(restored.columns), list(frame.columns))
        self.assertEqual(len(restored), 4)
        self.assertEqual(list(restored["sim_id"]), ["S01", "S01", "S02", "S02"])
        self.assertAlmostEqual(float(restored.loc[2, "value"]), 3.25)
        self.assertTrue(pd.isna(restored.loc[1, "value"]))

        chunks = list(read_table(path, chunksize=2))
        self.assertEqual([len(c) for c in chunks], [2, 2])
        self.assertEqual(sum(len(c) for c in chunks), 4)

    def test_hdf5_reads_compressed_2d_matrix(self) -> None:
        import h5py

        path = self.tmp / "matrix.h5"
        with h5py.File(path, "w") as handle:
            dataset = handle.create_dataset("data", data=[[1.0, 2.0], [3.0, 4.0]])
            dataset.attrs["columns"] = ["a", "b"]
        restored = read_table(path)
        self.assertEqual(list(restored.columns), ["a", "b"])
        self.assertEqual(restored.shape, (2, 2))


@unittest.skipUnless(HAS_NETCDF, "需要安装可选依赖: pip install 'scidata-pipeline[netcdf]'")
class NetcdfRoundTripTestCase(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        self.tmp = Path(self._tmp.name)

    def tearDown(self) -> None:
        self._tmp.cleanup()

    def test_netcdf_roundtrip_and_chunked_read(self) -> None:
        frame = pd.DataFrame(
            {
                "step": [1, 2, 3, 4],
                "value": [1.5, 2.5, 3.25, 4.0],
                "cost_ms": [100.0, 120.5, 98.0, 101.0],
            }
        )
        path = self.tmp / "table.nc"
        write_table(frame, path)
        restored = read_table(path)
        self.assertIsInstance(restored, pd.DataFrame)
        self.assertEqual(list(restored.columns), list(frame.columns))
        self.assertEqual(len(restored), 4)
        self.assertAlmostEqual(float(restored.loc[2, "value"]), 3.25)

        chunks = list(read_table(path, chunksize=2))
        self.assertEqual([len(c) for c in chunks], [2, 2])


if __name__ == "__main__":
    unittest.main()
