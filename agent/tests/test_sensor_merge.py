from __future__ import annotations

from arena_agent.metrics import MetricsCollector


class FakeSensors:
    def read(self):
        return {
            "cpu": {"name": "AMD Ryzen 7", "tempC": 61.5, "loadPercent": 22, "powerW": 88.4},
            "gpu": {"name": "NVIDIA RTX 4070", "tempC": 70, "hotspotTempC": 83, "loadPercent": 95, "powerW": 180.5, "fanRpm": 1800},
            "fans": [{"name": "CPU Fan", "rpm": 1450}, {"name": "GPU Fan", "rpm": 1800}],
        }


def test_sensor_helper_merges_power_and_fans():
    collector = MetricsCollector()
    collector._sensors = FakeSensors()
    cpu = {"name": "", "tempC": 0, "loadPercent": 0}
    gpu = {"name": "", "tempC": 0, "loadPercent": 0, "fanRpm": None}
    fans: list[dict] = []

    collector._merge_sensor_helper(cpu, gpu, fans)

    assert cpu["name"] == "AMD Ryzen 7"
    assert cpu["powerW"] == 88.4
    assert gpu["powerW"] == 180.5
    assert gpu["hotspotTempC"] == 83
    assert {item["name"]: item["rpm"] for item in fans} == {"CPU Fan": 1450, "GPU Fan": 1800}
