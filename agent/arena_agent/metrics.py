from __future__ import annotations

import platform
import time
from types import SimpleNamespace
from typing import Any

import psutil

from . import system_info
from .sensors import SensorHelper


def network_counters():
    counters = psutil.net_io_counters()
    if counters and (int(counters.bytes_recv) or int(counters.bytes_sent)):
        return counters
    # Some Windows adapters report zero in the aggregate view while their
    # per-interface counters are populated.
    try:
        per_interface = psutil.net_io_counters(pernic=True) or {}
        received = sum(int(item.bytes_recv) for item in per_interface.values() if item)
        sent = sum(int(item.bytes_sent) for item in per_interface.values() if item)
        if received or sent:
            return SimpleNamespace(bytes_recv=received, bytes_sent=sent)
    except Exception:
        pass
    return counters


def normalize_mount(mountpoint: str) -> str:
    value = str(mountpoint or "").strip()
    if len(value) >= 2 and value[1] == ":":
        return value[:2].upper()
    return value.rstrip("\\/") or value


def compute_network_rates(previous: tuple[float, int, int] | None, counters, now: float) -> tuple[float, float, tuple[float, int, int]]:
    state = (now, int(counters.bytes_recv), int(counters.bytes_sent))
    if previous is None:
        return 0.0, 0.0, state
    elapsed = max(0.001, now - previous[0])
    down = max(0.0, (state[1] - previous[1]) * 8 / elapsed / 1_000_000)
    up = max(0.0, (state[2] - previous[2]) * 8 / elapsed / 1_000_000)
    return round(down, 2), round(up, 2), state


def pick_max_fan(sensors: dict[str, list]) -> int:
    values = []
    for entries in (sensors or {}).values():
        for entry in entries or []:
            value = getattr(entry, "current", None)
            if value is not None:
                try:
                    values.append(int(float(value)))
                except (TypeError, ValueError):
                    pass
    return max(values, default=0)


def pick_cpu_temperature(sensors: dict[str, list]) -> int:
    preferred = ("coretemp", "k10temp", "zenpower", "cpu_thermal", "acpitz")
    values = []
    for key in preferred:
        for entry in (sensors or {}).get(key, []) or []:
            value = getattr(entry, "current", None)
            if value is not None:
                try:
                    values.append(float(value))
                except (TypeError, ValueError):
                    pass
    if not values:
        for entries in (sensors or {}).values():
            for entry in entries or []:
                if getattr(entry, "current", None) is not None:
                    try:
                        values.append(float(entry.current))
                    except (TypeError, ValueError):
                        pass
    return int(round(max(values))) if values else 0


def cpu_name() -> str:
    if platform.system() == "Windows":
        try:
            import wmi

            for item in wmi.WMI().Win32_Processor():
                if item.Name:
                    return str(item.Name).strip()
        except Exception:
            pass
    try:
        with open("/proc/cpuinfo", encoding="utf-8") as handle:
            for line in handle:
                if line.lower().startswith("model name"):
                    return line.split(":", 1)[1].strip()
    except OSError:
        pass
    return platform.processor() or "CPU"


class MetricsCollector:
    def __init__(self):
        self._prev_net: tuple[float, int, int] | None = None
        self._nvml = None
        self._lhm = None
        self._lhm_checked = False
        self._sensors = SensorHelper()
        self._cpu_name = ""
        psutil.cpu_percent(interval=None)

    def _init_nvml(self):
        if self._nvml is not None:
            return self._nvml
        try:
            import pynvml

            pynvml.nvmlInit()
            self._nvml = pynvml
        except Exception:
            self._nvml = False
        return self._nvml

    def _init_lhm(self):
        if self._lhm_checked:
            return self._lhm
        self._lhm_checked = True
        for namespace in (r"root\LibreHardwareMonitor", r"root\OpenHardwareMonitor"):
            try:
                import wmi

                self._lhm = wmi.WMI(namespace=namespace)
                break
            except Exception:
                self._lhm = None
        return self._lhm

    def _gpu(self) -> dict[str, Any]:
        gpu = {
            "name": "",
            "tempC": 0,
            "loadPercent": 0,
            "fanPercent": None,
            "fanRpm": None,
            "memoryUsedPercent": None,
        }
        nvml = self._init_nvml()
        if nvml:
            try:
                handle = nvml.nvmlDeviceGetHandleByIndex(0)
                gpu["name"] = nvml.nvmlDeviceGetName(handle)
                if isinstance(gpu["name"], bytes):
                    gpu["name"] = gpu["name"].decode("utf-8", "ignore")
                gpu["tempC"] = int(nvml.nvmlDeviceGetTemperature(handle, nvml.NVML_TEMPERATURE_GPU))
                util = nvml.nvmlDeviceGetUtilizationRates(handle)
                gpu["loadPercent"] = int(util.gpu)
                try:
                    gpu["fanPercent"] = int(nvml.nvmlDeviceGetFanSpeed(handle))
                except Exception:
                    pass
                try:
                    mem = nvml.nvmlDeviceGetMemoryInfo(handle)
                    gpu["memoryUsedPercent"] = round(mem.used / max(1, mem.total) * 100)
                except Exception:
                    pass
                return gpu
            except Exception:
                pass

        lhm = self._init_lhm()
        if lhm:
            try:
                sensors = lhm.Sensor()
                for sensor in sensors:
                    name = str(getattr(sensor, "Name", ""))
                    kind = str(getattr(sensor, "SensorType", ""))
                    value = getattr(sensor, "Value", None)
                    if value is None:
                        continue
                    lowered = name.lower()
                    if kind == "Temperature" and "gpu" in lowered and not gpu["tempC"]:
                        gpu["tempC"] = int(round(float(value)))
                    elif kind == "Load" and "gpu" in lowered and not gpu["loadPercent"]:
                        gpu["loadPercent"] = int(round(float(value)))
                    elif kind == "Fan" and "gpu" in lowered and gpu["fanRpm"] is None:
                        gpu["fanRpm"] = int(round(float(value)))
                if gpu["tempC"] and not gpu["name"]:
                    gpu["name"] = "GPU"
            except Exception:
                pass
        return gpu

    def _fans(self) -> list[dict[str, Any]]:
        fans: list[dict[str, Any]] = []
        try:
            for name, entries in (psutil.sensors_fans() or {}).items():
                for index, entry in enumerate(entries or []):
                    rpm = getattr(entry, "current", None)
                    if rpm is not None:
                        fans.append({"name": f"{name} {index + 1}", "rpm": int(float(rpm))})
        except Exception:
            pass
        if not fans:
            lhm = self._init_lhm()
            if lhm:
                try:
                    for sensor in lhm.Sensor():
                        if str(getattr(sensor, "SensorType", "")) == "Fan" and getattr(sensor, "Value", None) is not None:
                            fans.append({"name": str(getattr(sensor, "Name", "Fan")), "rpm": int(round(float(sensor.Value)))})
                except Exception:
                    pass
        return fans

    def _cpu_temperature(self) -> int:
        try:
            value = pick_cpu_temperature(psutil.sensors_temperatures())
            if value:
                return value
        except Exception:
            pass
        lhm = self._init_lhm()
        if lhm:
            try:
                values = []
                for sensor in lhm.Sensor():
                    if str(getattr(sensor, "SensorType", "")) != "Temperature":
                        continue
                    name = str(getattr(sensor, "Name", ""))
                    if "CPU" in name or "Package" in name or "Core" in name:
                        if getattr(sensor, "Value", None) is not None:
                            values.append(float(sensor.Value))
                if values:
                    return int(round(max(values)))
            except Exception:
                pass
        if platform.system() == "Windows":
            try:
                import wmi

                values = []
                for sensor in wmi.WMI(namespace=r"root\WMI").MSAcpi_ThermalZoneTemperature():
                    value = getattr(sensor, "CurrentTemperature", None)
                    if value:
                        values.append(float(value) / 10.0 - 273.15)
                if values:
                    return int(round(max(values)))
            except Exception:
                pass
        return 0

    def _disks(self) -> list[dict[str, Any]]:
        result = []
        try:
            partitions = psutil.disk_partitions(all=False)
        except Exception:
            partitions = []
        seen = set()
        for part in partitions:
            mount = normalize_mount(part.mountpoint)
            if mount in seen:
                continue
            if "cdrom" in (part.opts or "").lower() or not part.fstype:
                continue
            try:
                usage = psutil.disk_usage(part.mountpoint)
            except Exception:
                continue
            if usage.total <= 0:
                continue
            seen.add(mount)
            result.append(
                {
                    "mount": mount,
                    "label": part.device,
                    "totalBytes": int(usage.total),
                    "usedBytes": int(usage.used),
                    "percent": round(float(usage.percent), 1),
                }
            )
        return result

    def collect(self) -> dict[str, Any]:
        now = time.monotonic()
        try:
            counters = network_counters()
            down, up, self._prev_net = compute_network_rates(self._prev_net, counters, now)
        except Exception:
            down, up = 0.0, 0.0
        if not self._cpu_name:
            self._cpu_name = cpu_name()
        gpu = self._gpu()
        fans = self._fans()
        if gpu.get("fanRpm") and not any(f["name"].lower().startswith("gpu") for f in fans):
            fans.append({"name": "GPU Fan", "rpm": int(gpu["fanRpm"])})
        try:
            cpu_load = float(psutil.cpu_percent(interval=None))
        except Exception:
            cpu_load = 0.0
        cpu = {
            "name": self._cpu_name,
            "tempC": self._cpu_temperature(),
            "loadPercent": round(cpu_load, 1),
            "cores": psutil.cpu_count(logical=True) or 0,
        }
        self._merge_sensor_helper(cpu, gpu, fans)
        try:
            uptime = int(time.time() - psutil.boot_time())
        except Exception:
            uptime = 0
        return {
            "cpu": cpu,
            "gpu": gpu,
            "fans": fans,
            "disks": self._disks(),
            "network": {
                "downMbps": down,
                "upMbps": up,
                "ip": system_info.primary_ip(),
                "mac": system_info.primary_mac(),
            },
            "uptimeSec": uptime,
        }

    def _merge_sensor_helper(self, cpu: dict, gpu: dict, fans: list[dict]) -> None:
        data = self._sensors.read()
        if not data:
            return
        helper_cpu = data.get("cpu") if isinstance(data.get("cpu"), dict) else {}
        helper_gpu = data.get("gpu") if isinstance(data.get("gpu"), dict) else {}
        for key, target in (("name", "name"), ("tempC", "tempC"), ("loadPercent", "loadPercent"), ("powerW", "powerW")):
            value = helper_cpu.get(key)
            if key == "name":
                if value and not cpu.get("name"):
                    cpu["name"] = str(value)
            elif value not in (None, 0, 0.0):
                cpu[target] = value
        for key in ("name", "tempC", "hotspotTempC", "loadPercent", "powerW", "fanRpm", "fanPercent", "memoryUsedPercent"):
            value = helper_gpu.get(key)
            if key == "name":
                if value:
                    gpu["name"] = str(value)
            elif value not in (None, 0, 0.0):
                gpu[key] = value
        helper_fans = data.get("fans") if isinstance(data.get("fans"), list) else []
        existing = {str(item.get("name", "")).lower(): item for item in fans}
        for item in helper_fans:
            if not isinstance(item, dict):
                continue
            name = str(item.get("name") or "Fan").strip()
            rpm = int(float(item.get("rpm") or 0))
            if rpm <= 0:
                continue
            key = name.lower()
            if key in existing:
                existing[key]["rpm"] = rpm
            else:
                entry = {"name": name, "rpm": rpm}
                fans.append(entry)
                existing[key] = entry

    def close(self):
        self._sensors.close()
        if self._nvml:
            try:
                self._nvml.nvmlShutdown()
            except Exception:
                pass
            self._nvml = None
