"""Run the real P0 quality benchmark and generate the demo profile/validate artifacts.

Usage:
    python bench/quality/run.py [--rows 1200] [--seed 20261222] [--no-plugin]

All numbers in ``results-0.3.0.json`` are produced by an actual execution. The demo
contract, validation report and runtime manifest are generated in the same run so
the DSH dashboard only displays reproducible, checked-in evidence.
"""

from __future__ import annotations

import argparse
import json
import shutil
import sys
import tempfile
from pathlib import Path

import pandas as pd

ROOT = Path(__file__).resolve().parents[2]
if str(ROOT / "src") not in sys.path:
    sys.path.insert(0, str(ROOT / "src"))

from scidata_pipeline.drift import validate_baseline  # noqa: E402
from scidata_pipeline.pipeline import run as run_pipeline  # noqa: E402
from scidata_pipeline.profile import build_contract, write_contract  # noqa: E402
from scidata_pipeline.quality_bench import (  # noqa: E402
    consistency_ok,
    format_quality_report,
    run_quality_bench,
)


def _generate_demo_artifacts(out_dir: Path) -> None:
    demo_csv = ROOT / "examples" / "sample_raw.csv"
    frame = pd.read_csv(demo_csv)
    contract = build_contract(frame, source="examples/sample_raw.csv")
    write_contract(contract, out_dir / "contract-demo.yaml")

    validation = validate_baseline(frame, contract)
    (out_dir / "validation-demo.json").write_text(
        json.dumps(validation, ensure_ascii=False, indent=2, sort_keys=True) + "\n",
        encoding="utf-8",
    )

    temp = Path(tempfile.mkdtemp(prefix="scidata-demo-run-"))
    try:
        manifest_path = temp / "manifest.json"
        config_path = temp / "demo.yaml"
        config_path.write_text(
            "\n".join(
                [
                    f'input: "{demo_csv.as_posix()}"',
                    f'output_cleaned: "{(temp / "cleaned.csv").as_posix()}"',
                    f'output_summary: "{(temp / "summary.json").as_posix()}"',
                    f'output_manifest: "{manifest_path.as_posix()}"',
                    "value_columns: [value, cost_ms]",
                    "cost_column: cost_ms",
                    "id_columns: [sim_id, step]",
                    "fill_strategy: median",
                    "outlier_method: iqr",
                    "iqr_k: 1.5",
                    "",
                ]
            ),
            encoding="utf-8",
        )
        result = run_pipeline(config_path, quiet=True)
        manifest = result["manifest"]
        (out_dir / "demo-run-manifest.json").write_text(
            json.dumps(manifest, ensure_ascii=False, indent=2, sort_keys=True) + "\n",
            encoding="utf-8",
        )
        # v1.0.4: the read-only audit snapshot (scidata audit) also reads the
        # real run summary; keep it next to the manifest from the same run.
        (out_dir / "demo-summary.json").write_text(
            json.dumps(result["summary"], ensure_ascii=False, indent=2, sort_keys=True) + "\n",
            encoding="utf-8",
        )
    finally:
        shutil.rmtree(temp, ignore_errors=True)


def main() -> int:
    parser = argparse.ArgumentParser(description="SciData-Pipeline P0 quality benchmark")
    parser.add_argument("--rows", type=int, default=1200)
    parser.add_argument("--seed", type=int, default=20261222)
    parser.add_argument("--out", type=Path, default=ROOT / "bench" / "quality" / "results-0.3.0.json")
    parser.add_argument("--skip-plugin", action="store_true")
    args = parser.parse_args()

    report = run_quality_bench(
        rows=args.rows,
        seed=args.seed,
        output_path=args.out,
        run_plugin=not args.skip_plugin,
    )
    print(format_quality_report(report))
    _generate_demo_artifacts(args.out.parent)
    ok = consistency_ok(report) if not args.skip_plugin else True
    if not ok:
        print("[quality-bench] consistency check failed", file=sys.stderr)
        return 1
    print(f"[quality-bench] saved: {args.out}")
    print(f"[quality-bench] demo artifacts: {args.out.parent}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())