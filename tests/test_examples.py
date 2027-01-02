"""v1.1.0 文档示例可执行测试：独立脚本 + Notebook 代码单元。"""

from __future__ import annotations

import contextlib
import hashlib
import io
import json
import os
import runpy
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
RAW = ROOT / "examples" / "sample_raw.csv"


def _sha(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


class ExamplesTestCase(unittest.TestCase):
    def test_api_quickstart_script_runs_and_preserves_raw(self) -> None:
        before = _sha(RAW)
        buffer = io.StringIO()
        cwd = Path.cwd()
        try:
            os.chdir(ROOT)
            with contextlib.redirect_stdout(buffer):
                runpy.run_path(str(ROOT / "examples" / "api_quickstart.py"), run_name="__main__")
        finally:
            os.chdir(cwd)
        out = buffer.getvalue()
        self.assertEqual(_sha(RAW), before)
        self.assertIn("[profile] readonly = True", out)
        self.assertIn("[validate] ok = True", out)
        self.assertIn("[audit] available = True", out)
        self.assertIn("rawUnchanged = True", out)
        self.assertIn("raw SHA-256 unchanged", out)

    def test_notebook_is_valid_and_code_cells_execute(self) -> None:
        notebook_path = ROOT / "examples" / "notebook_quickstart.ipynb"
        payload = json.loads(notebook_path.read_text(encoding="utf-8"))
        self.assertEqual(payload["nbformat"], 4)
        code_cells = [cell for cell in payload["cells"] if cell.get("cell_type") == "code"]
        self.assertGreaterEqual(len(code_cells), 4)
        before = _sha(RAW)
        namespace: dict[str, object] = {}
        cwd = Path.cwd()
        try:
            os.chdir(ROOT)
            buffer = io.StringIO()
            with contextlib.redirect_stdout(buffer):
                for cell in code_cells:
                    source = "".join(cell["source"]) if isinstance(cell["source"], list) else cell["source"]
                    code = compile(source, str(notebook_path), "exec")
                    exec(code, namespace, namespace)
        finally:
            os.chdir(cwd)
        self.assertEqual(_sha(RAW), before)
        out = buffer.getvalue()
        self.assertIn("SciData-Pipeline 1.1.0", out)
        self.assertIn("validation ok = True", out)
        self.assertIn("audit available = True", out)
        self.assertIn("rawUnchanged = True", out)


if __name__ == "__main__":
    unittest.main()
