from __future__ import annotations

import subprocess
import sys


def _run(args: list[str]):
    subprocess.Popen(args, close_fds=True)


def reboot(delay_seconds: int = 0) -> dict:
    delay = max(0, int(delay_seconds))
    if sys.platform.startswith("win"):
        _run(["shutdown", "/r", "/t", str(delay), "/f"])
    elif sys.platform == "darwin":
        _run(["osascript", "-e", 'tell app "System Events" to restart'])
    else:
        _run(["systemctl", "reboot"])
    return {"action": "reboot", "delay": delay}


def shutdown(delay_seconds: int = 0) -> dict:
    delay = max(0, int(delay_seconds))
    if sys.platform.startswith("win"):
        _run(["shutdown", "/s", "/t", str(delay), "/f"])
    elif sys.platform == "darwin":
        _run(["osascript", "-e", 'tell app "System Events" to shut down'])
    else:
        _run(["systemctl", "poweroff"])
    return {"action": "shutdown", "delay": delay}
