from __future__ import annotations

import platform
import socket
import sys

try:
    import psutil
except Exception:  # pragma: no cover - psutil is a hard requirement
    psutil = None


def hostname() -> str:
    return socket.gethostname() or platform.node() or "PC"


def primary_ip() -> str:
    if psutil is not None:
        candidates = []
        for name, addrs in psutil.net_if_addrs().items():
            for addr in addrs:
                if getattr(addr, "family", None) == socket.AF_INET and not addr.address.startswith("127."):
                    candidates.append((name, addr.address))
        for preferred in ("Ethernet", "eth", "Wi-Fi", "wlan", "en"):
            for name, address in candidates:
                if preferred.lower() in name.lower():
                    return address
        if candidates:
            return candidates[0][1]
    try:
        return socket.gethostbyname(hostname())
    except OSError:
        return "127.0.0.1"


def primary_mac() -> str:
    if psutil is not None:
        for name, addrs in psutil.net_if_addrs().items():
            for addr in addrs:
                if getattr(addr, "family", None) == psutil.AF_LINK and not addr.address.startswith("00:00:00"):
                    return addr.address.replace("-", ":").upper()
    try:
        import uuid

        return ":".join([f"{uuid.getnode():012X}"[i : i + 2] for i in range(0, 12, 2)])
    except Exception:
        return ""


def os_name() -> str:
    if sys.platform.startswith("win"):
        return f"Windows {platform.release()}"
    if sys.platform == "darwin":
        return f"macOS {platform.mac_ver()[0]}"
    try:
        with open("/etc/os-release", encoding="utf-8") as handle:
            for line in handle:
                if line.startswith("PRETTY_NAME="):
                    return line.split("=", 1)[1].strip().strip('"')
    except OSError:
        pass
    return platform.platform()


def system_payload() -> dict:
    return {
        "hostname": hostname(),
        "ip": primary_ip(),
        "mac": primary_mac(),
        "platform": sys.platform,
        "os": os_name(),
    }
