from types import SimpleNamespace

from arena_agent.metrics import compute_network_rates, normalize_mount, pick_cpu_temperature, pick_max_fan


def test_normalize_mount():
    assert normalize_mount("C:\\") == "C:"
    assert normalize_mount("d:/") == "D:"
    assert normalize_mount("/") == "/"


def test_network_rates():
    counters = SimpleNamespace(bytes_recv=1000, bytes_sent=500)
    down, up, state = compute_network_rates(None, counters, 10.0)
    assert (down, up) == (0.0, 0.0)
    counters2 = SimpleNamespace(bytes_recv=1_251_000, bytes_sent=500_500)
    down, up, state2 = compute_network_rates(state, counters2, 12.0)
    assert down == 5.0
    assert up == 2.0
    assert state2[0] == 12.0


def test_pick_fan_and_temperature():
    fans = {"cpu": [SimpleNamespace(current=1200), SimpleNamespace(current=1500)]}
    assert pick_max_fan(fans) == 1500
    temps = {"coretemp": [SimpleNamespace(current=54.0), SimpleNamespace(current=61.5)]}
    assert pick_cpu_temperature(temps) == 62
    assert pick_max_fan({}) == 0
    assert pick_cpu_temperature({}) == 0
