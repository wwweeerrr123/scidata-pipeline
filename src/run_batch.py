"""批量执行入口。

用法（在项目根目录）：
    python src/run_batch.py --config configs/demo.yaml

做三件事：读配置 -> 读原始 CSV -> 清洗 + 汇总 -> 落盘 cleaned.csv / summary.json。
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

import pandas as pd
import yaml

# --- 导入处理 ---------------------------------------------------------------
# 直接 `python src/run_batch.py` 时，sys.path[0] 是 src/ 而不是项目根目录，
# 因此既不能 `import src.clean`（项目根目录不在 sys.path），也可能和第三方包重名。
# 这里把本文件所在目录（src/）显式加入 sys.path，再用模块名导入，
# 保证“在任意目录下执行都不会 ModuleNotFoundError”。
SRC_DIR = Path(__file__).resolve().parent
PROJECT_ROOT = SRC_DIR.parent
if str(SRC_DIR) not in sys.path:
    sys.path.insert(0, str(SRC_DIR))

from clean import clean_dataframe  # noqa: E402
from metrics import summarize  # noqa: E402


def parse_args(argv=None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="SciData-Pipeline: 原始日志清洗 + 批量指标汇总"
    )
    parser.add_argument(
        "--config",
        required=True,
        help="YAML 配置文件路径，例如 configs/demo.yaml",
    )
    return parser.parse_args(argv)


def resolve_path(path_str: str, config_path: Path) -> Path:
    """相对路径优先按项目根目录解析，其次按配置文件所在目录解析。"""
    path = Path(path_str).expanduser()
    if path.is_absolute():
        return path
    from_root = (PROJECT_ROOT / path).resolve()
    if from_root.exists() or not (config_path.parent / path).exists():
        return from_root
    return (config_path.parent / path).resolve()


def load_config(config_path: Path) -> dict:
    if not config_path.is_file():
        raise FileNotFoundError(f"配置文件不存在: {config_path}")
    with config_path.open("r", encoding="utf-8") as f:
        config = yaml.safe_load(f) or {}
    if "input" not in config:
        raise KeyError("配置文件缺少必填字段 input")
    return config


def run(config_path: Path) -> dict:
    config = load_config(config_path)

    input_path = resolve_path(str(config["input"]), config_path)
    cleaned_path = resolve_path(
        str(config.get("output_cleaned", "examples/cleaned.csv")), config_path
    )
    summary_path = resolve_path(
        str(config.get("output_summary", "examples/summary.json")), config_path
    )

    if not input_path.is_file():
        raise FileNotFoundError(f"输入数据不存在: {input_path}")

    raw_df = pd.read_csv(input_path)
    print(f"[1/4] 读取原始数据: {input_path.name} ({len(raw_df)} 行, {raw_df.shape[1]} 列)")

    cleaned_df, clean_report = clean_dataframe(
        raw_df,
        value_columns=config.get("value_columns", ["value"]),
        cost_column=config.get("cost_column", "cost_ms"),
        iqr_k=float(config.get("iqr_k", 1.5)),
        fill_strategy=str(config.get("fill_strategy", "median")),
        outlier_method=str(config.get("outlier_method", "iqr")),
        mad_k=float(config.get("mad_k", 3.0)),
    )
    filled_total = sum(clean_report["filled"].values())  # type: ignore[union-attr]
    clipped_total = sum(
        item["clipped"] for item in clean_report["clip"].values()  # type: ignore[union-attr]
    )
    print(f"[2/4] 清洗完成: 填充缺失 {filled_total} 个, 截断异常 {clipped_total} 个")

    summary = summarize(
        cleaned_df,
        value_columns=config.get("value_columns", ["value"]),
        cost_column=config.get("cost_column", "cost_ms"),
        id_columns=config.get("id_columns", []),
    )
    summary["source"] = input_path.name
    summary["cleaning"] = clean_report
    print(f"[3/4] 指标汇总完成: 样本数 {summary['samples']}")

    cleaned_path.parent.mkdir(parents=True, exist_ok=True)
    summary_path.parent.mkdir(parents=True, exist_ok=True)
    cleaned_df.to_csv(cleaned_path, index=False, encoding="utf-8")
    with summary_path.open("w", encoding="utf-8") as f:
        json.dump(summary, f, ensure_ascii=False, indent=2)
    print(f"[4/4] 结果已保存: {cleaned_path} | {summary_path}")

    return summary


def main(argv=None) -> int:
    args = parse_args(argv)
    config_path = Path(args.config).expanduser()
    if not config_path.is_absolute():
        config_path = (PROJECT_ROOT / config_path).resolve()
    try:
        run(config_path)
    except Exception as exc:  # 简化版：统一提示，避免长堆栈干扰使用者
        print(f"[error] 运行失败: {exc}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())