from __future__ import annotations

import os
import re
import shutil
import subprocess
import sys
import time
from pathlib import Path

_CACHE: dict[str, object] = {"at": 0.0, "value": ""}
_ID_RE = re.compile(r"\b\d{6,}\b")


def executable() -> str:
    configured = os.environ.get("RUSTDESK_EXE", "").strip()
    candidates = [
        configured,
        r"C:\Program Files\RustDesk\rustdesk.exe",
        r"C:\Program Files (x86)\RustDesk\rustdesk.exe",
        str(Path(os.environ.get("LOCALAPPDATA", "")) / "Programs" / "RustDesk" / "rustdesk.exe"),
    ]
    for candidate in candidates:
        if candidate and os.path.isfile(candidate):
            return candidate
    found = shutil.which("rustdesk.exe") or shutil.which("rustdesk")
    return found or ""


def get_id() -> str:
    if not sys.platform.startswith("win"):
        return ""
    now = time.monotonic()
    if now - float(_CACHE["at"] or 0) < 60:
        return str(_CACHE["value"] or "")
    _CACHE["at"] = now
    exe = executable()
    if not exe:
        _CACHE["value"] = ""
        return ""
    try:
        completed = subprocess.run(
            [exe, "--get-id"],
            capture_output=True,
            text=True,
            timeout=5,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )
        output = f"{completed.stdout or ''}\n{completed.stderr or ''}"
        match = _ID_RE.search(output)
        _CACHE["value"] = match.group(0) if match else ""
    except Exception:
        _CACHE["value"] = ""
    return str(_CACHE["value"] or "")
