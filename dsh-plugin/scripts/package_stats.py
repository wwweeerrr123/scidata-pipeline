"""Print package tarball statistics as JSON (stdlib only; used by scripts/sync-dashboard.mjs)."""

from __future__ import annotations

import json
import sys
import tarfile
from pathlib import Path


def main(path: str) -> int:
    p = Path(path)
    with tarfile.open(p, "r:gz") as tf:
        members = [m for m in tf.getmembers() if m.isfile()]
    sizes = sorted(((m.size, m.name) for m in members), reverse=True)
    out = {
        "tarball": str(p),
        "tarball_bytes": p.stat().st_size,
        "files": len(members),
        "uncompressed_bytes": sum(m.size for m in members),
        "largest": [{"path": n, "bytes": s} for s, n in sizes[:12]],
        "png_bytes": sum(s for s, n in sizes if n.endswith(".png")),
        "js_bytes": sum(s for s, n in sizes if n.endswith(".js")),
        "lib_bytes": sum(s for s, n in sizes if "/lib/" in n.replace("\\", "/") and n.endswith(".js")),
        "client_bytes": sum(s for s, n in sizes if n.endswith("/client.js") or n == "package/client.js"),
        "docs_bytes": sum(s for s, n in sizes if n.endswith((".md", ".json", ".svg", ".yml", ".yaml"))),
    }
    payload = json.dumps(out, ensure_ascii=False, indent=1)
    if len(sys.argv) > 2:
        Path(sys.argv[2]).write_text(payload + "\n", encoding="utf-8")
    print(payload)
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1]))