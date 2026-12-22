"""可复现审计 manifest。

一次运行结束后，把"这份结果由什么产生"固定下来：输入文件指纹、配置快照、
代码版本、运行环境、时间戳，以及清洗审计字段。目的是别人拿到 summary.json
时能判断它是不是与当前仓库、当前配置对应的结果。
"""

from __future__ import annotations

import hashlib
import json
import platform
import subprocess
import sys
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, Mapping, Optional, Sequence


def sha256_file(path: Path, chunk_size: int = 1 << 20) -> str:
    """流式计算文件 SHA256，避免大文件一次性读入内存。"""
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        while True:
            block = handle.read(chunk_size)
            if not block:
                break
            digest.update(block)
    return digest.hexdigest()


def git_commit(cwd: Optional[Path] = None) -> str:
    """当前仓库 HEAD，取不到时返回 'unknown'（例如从 wheel 安装运行）。"""
    try:
        out = subprocess.run(
            ["git", "rev-parse", "HEAD"],
            cwd=str(cwd) if cwd else None,
            capture_output=True,
            text=True,
            timeout=5,
            check=False,
        )
    except (OSError, subprocess.SubprocessError):
        return "unknown"
    commit = out.stdout.strip()
    return commit if out.returncode == 0 and commit else "unknown"


def git_dirty(cwd: Optional[Path] = None) -> Optional[bool]:
    """工作区是否有未提交改动；不是 git 仓库时返回 None。"""
    try:
        out = subprocess.run(
            ["git", "status", "--porcelain"],
            cwd=str(cwd) if cwd else None,
            capture_output=True,
            text=True,
            timeout=5,
            check=False,
        )
    except (OSError, subprocess.SubprocessError):
        return None
    if out.returncode != 0:
        return None
    return bool(out.stdout.strip())


def runtime_info() -> Dict[str, Any]:
    import pandas

    return {
        "python": sys.version.split()[0],
        "implementation": platform.python_implementation(),
        "platform": platform.platform(),
        "pandas": pandas.__version__,
        "executable": sys.executable,
    }


def manifest_fingerprint(manifest: Mapping[str, Any]) -> str:
    """确定性的运行指纹：覆盖输入哈希、配置、清洗审计、版本与 git commit。

    忽略时间戳、绝对路径与输出路径，因此同一输入 + 配置 + 代码可复现同一指纹。
    """
    inputs = []
    for item in manifest.get("inputs") or []:
        if isinstance(item, Mapping):
            inputs.append(
                {
                    "name": item.get("name"),
                    "sha256": item.get("sha256"),
                    "bytes": item.get("bytes"),
                }
            )
    raw_git = manifest.get("git")
    git: Mapping[str, Any] = raw_git if isinstance(raw_git, Mapping) else {}
    core = {
        "tool": manifest.get("tool"),
        "version": manifest.get("version"),
        "inputs": inputs,
        "config": manifest.get("config"),
        "cleaning": manifest.get("cleaning"),
        "git_commit": git.get("commit"),
    }
    encoded = json.dumps(core, sort_keys=True, ensure_ascii=False, separators=(",", ":"), default=str)
    return "sha256:" + hashlib.sha256(encoded.encode("utf-8")).hexdigest()


def build_manifest(
    inputs: Sequence[Path],
    config: Mapping[str, Any],
    config_path: Optional[Path] = None,
    cleaning: Optional[Mapping[str, Any]] = None,
    extra: Optional[Mapping[str, Any]] = None,
) -> Dict[str, Any]:
    """组装 manifest；所有字段都是 JSON 可序列化的基本类型。"""
    from . import __version__

    files = []
    for path in inputs:
        item: Dict[str, Any] = {"path": str(path), "name": path.name}
        if path.is_file():
            item["sha256"] = sha256_file(path)
            item["bytes"] = path.stat().st_size
        files.append(item)

    commit = git_commit()
    manifest: Dict[str, Any] = {
        "tool": "scidata-pipeline",
        "version": __version__,
        "generated_at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "inputs": files,
        "config": dict(config),
        "config_path": str(config_path) if config_path else None,
        "git": {"commit": commit, "dirty": git_dirty()},
        "runtime": runtime_info(),
        "cleaning": dict(cleaning) if cleaning else None,
    }
    manifest["fingerprint"] = manifest_fingerprint(manifest)
    if extra:
        manifest["extra"] = dict(extra)
    return manifest