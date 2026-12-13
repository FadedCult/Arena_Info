from __future__ import annotations

import base64
import os
import shutil
import subprocess
import sys
import time
from pathlib import Path

MAX_DOWNLOAD_BYTES = 64 * 1024 * 1024


def default_root() -> str:
    if sys.platform.startswith("win"):
        return "C:\\"
    return "/"


def drive_roots() -> list[str]:
    if sys.platform.startswith("win"):
        roots = []
        for letter in "CDEFGHIJKLMNOPQRSTUVWXYZ":
            root = f"{letter}:\\"
            if os.path.exists(root):
                roots.append(root)
        return roots or [default_root()]
    return ["/"]


def normalize_path(value: str | None) -> str:
    raw = (value or "").strip()
    if not raw:
        return default_root()
    if sys.platform.startswith("win"):
        raw = raw.replace("/", "\\")
        if len(raw) == 2 and raw[1] == ":":
            raw += "\\"
        if not os.path.isabs(raw):
            raw = os.path.join(default_root(), raw)
        return os.path.normpath(raw)
    if not os.path.isabs(raw):
        raw = os.path.join("/", raw)
    return os.path.normpath(raw)


def is_root(path: str) -> bool:
    normalized = os.path.normpath(path)
    if sys.platform.startswith("win"):
        return len(normalized) <= 3 and normalized[1:2] == ":"
    return normalized == "/"


def list_dir(path: str | None) -> dict:
    target = normalize_path(path)
    if not os.path.isdir(target):
        target = default_root()
    entries = []
    try:
        with os.scandir(target) as iterator:
            for entry in iterator:
                try:
                    stat = entry.stat(follow_symlinks=False)
                    entries.append(
                        {
                            "name": entry.name,
                            "path": entry.path,
                            "isDir": entry.is_dir(follow_symlinks=False),
                            "size": 0 if entry.is_dir(follow_symlinks=False) else int(stat.st_size),
                            "modified": time.strftime("%Y-%m-%d %H:%M:%S", time.localtime(stat.st_mtime)),
                            "hidden": entry.name.startswith("."),
                        }
                    )
                except OSError:
                    continue
    except PermissionError:
        raise RuntimeError("Нет доступа к папке")
    entries.sort(key=lambda e: (not e["isDir"], e["name"].lower()))
    parent = os.path.dirname(target.rstrip("\\/")) if not is_root(target) else None
    if parent == target:
        parent = None
    return {"path": target, "parent": parent, "entries": entries, "roots": drive_roots()}


def download(path: str) -> dict:
    target = normalize_path(path)
    if not os.path.isfile(target):
        raise RuntimeError("Файл не найден")
    size = os.path.getsize(target)
    if size > MAX_DOWNLOAD_BYTES:
        raise RuntimeError("Файл слишком большой для передачи через админку")
    with open(target, "rb") as handle:
        data = base64.b64encode(handle.read()).decode("ascii")
    return {"name": os.path.basename(target), "size": size, "data": data}


def upload(path: str, data_b64: str) -> dict:
    target = normalize_path(path)
    if is_root(target):
        raise RuntimeError("Нельзя перезаписать корень диска")
    parent = os.path.dirname(target)
    if parent and not os.path.isdir(parent):
        os.makedirs(parent, exist_ok=True)
    data = base64.b64decode(data_b64 or "")
    with open(target, "wb") as handle:
        handle.write(data)
    return {"path": target, "size": len(data)}


def delete(path: str) -> dict:
    target = normalize_path(path)
    if is_root(target):
        raise RuntimeError("Нельзя удалить корень диска")
    if os.path.isdir(target) and not os.path.islink(target):
        shutil.rmtree(target)
    elif os.path.exists(target):
        os.remove(target)
    else:
        raise RuntimeError("Объект не найден")
    return {"path": target, "deleted": True}



def _path_size(path: str) -> int:
    total = 0
    try:
        with os.scandir(path) as iterator:
            for entry in iterator:
                try:
                    if entry.is_dir(follow_symlinks=False):
                        total += _path_size(entry.path)
                    else:
                        total += int(entry.stat(follow_symlinks=False).st_size)
                except OSError:
                    continue
    except OSError:
        pass
    return total


def cleanup_paths(paths: list[str] | None) -> dict:
    result: dict = {"paths": [], "freedBytes": 0, "errors": []}
    for raw in (paths or [])[:50]:
        target = normalize_path(raw)
        if is_root(target):
            result["errors"].append({"path": target, "error": "Нельзя очищать корень диска"})
            continue
        if not os.path.isdir(target):
            result["errors"].append({"path": target, "error": "Папка не найдена"})
            continue
        freed = 0
        errors = []
        try:
            with os.scandir(target) as iterator:
                entries = list(iterator)
            for entry in entries:
                try:
                    if entry.is_dir(follow_symlinks=False):
                        freed += _path_size(entry.path)
                        shutil.rmtree(entry.path)
                    else:
                        freed += int(entry.stat(follow_symlinks=False).st_size)
                        os.remove(entry.path)
                except OSError as exc:
                    errors.append({"path": entry.path, "error": str(exc)})
        except OSError as exc:
            errors.append({"path": target, "error": str(exc)})
        result["paths"].append({"path": target, "freedBytes": freed, "errors": errors})
        result["freedBytes"] += freed
        result["errors"].extend(errors)
    return result

def open_path(path: str | None) -> dict:
    target = normalize_path(path)
    if not os.path.exists(target):
        target = default_root()
    if sys.platform.startswith("win"):
        if os.path.isdir(target):
            subprocess.Popen(["explorer.exe", target])
        else:
            os.startfile(target)  # type: ignore[attr-defined]
    elif sys.platform == "darwin":
        subprocess.Popen(["open", target])
    else:
        subprocess.Popen(["xdg-open", target])
    return {"path": target, "opened": True}
