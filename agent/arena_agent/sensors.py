from __future__ import annotations

import json
import os
import queue
import subprocess
import sys
import threading
from pathlib import Path


class SensorHelper:
    """Persistent LibreHardwareMonitor helper shipped next to ArenaAgent.exe."""

    def __init__(self) -> None:
        self._process: subprocess.Popen | None = None
        self._lines: queue.Queue[str] = queue.Queue()
        self._lock = threading.Lock()
        self._disabled = False
        self._path = self._find_executable()

    @staticmethod
    def _find_executable() -> str:
        candidates = [
            os.environ.get("ARENA_SENSORS_EXE", ""),
            str(Path(sys.executable).with_name("ArenaSensors.exe")),
            str(Path(__file__).with_name("ArenaSensors.exe")),
            str(Path(os.environ.get("ProgramData", "")) / "ArenaInfo" / "Agent" / "ArenaSensors.exe"),
        ]
        for candidate in candidates:
            if candidate and os.path.isfile(candidate):
                return candidate
        return ""

    def _start(self) -> bool:
        if self._disabled or not self._path:
            return False
        try:
            self._process = subprocess.Popen(
                [self._path],
                stdin=subprocess.PIPE,
                stdout=subprocess.PIPE,
                stderr=subprocess.DEVNULL,
                text=True,
                bufsize=1,
                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
            )
        except Exception:
            self._disabled = True
            self._process = None
            return False

        def reader() -> None:
            try:
                for line in self._process.stdout or []:
                    self._lines.put(line)
            except Exception:
                pass

        threading.Thread(target=reader, name="arena-sensors", daemon=True).start()
        return True

    def read(self, timeout: float = 5.0) -> dict:
        with self._lock:
            if self._process is None or self._process.poll() is not None:
                if not self._start():
                    return {}
            try:
                assert self._process and self._process.stdin
                self._process.stdin.write("read\n")
                self._process.stdin.flush()
                line = self._lines.get(timeout=timeout)
                data = json.loads(line)
                return data if isinstance(data, dict) else {}
            except Exception:
                try:
                    if self._process:
                        self._process.kill()
                except Exception:
                    pass
                self._process = None
                return {}

    def close(self) -> None:
        process = self._process
        self._process = None
        if not process:
            return
        try:
            if process.stdin:
                process.stdin.write("quit\n")
                process.stdin.flush()
            process.wait(timeout=1)
        except Exception:
            try:
                process.kill()
            except Exception:
                pass
