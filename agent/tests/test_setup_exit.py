from __future__ import annotations

import sys
import types

from arena_agent import __main__ as agent_main
from arena_agent.config import AgentConfig


def test_setup_process_exits_after_saving(monkeypatch, tmp_path):
    config = AgentConfig(
        name="GAME-PC",
        server_url="http://192.168.1.10:17001",
        key="test-key",
        first_run_done=False,
    )

    class FakeStore:
        def __init__(self, _directory=None):
            self.directory = tmp_path

        def ensure(self, _server="", _key="", _name=""):
            return config

        def save(self, value):
            return value

    monkeypatch.setattr(agent_main, "ConfigStore", FakeStore)
    monkeypatch.setattr(agent_main, "build_logger", lambda *_args, **_kwargs: (None, lambda *_a, **_k: None))
    fake_setup = types.ModuleType("arena_agent.setup_ui")
    def fake_run(current):
        current.first_run_done = True
        return current

    fake_setup.run_setup = fake_run
    monkeypatch.setitem(sys.modules, "arena_agent.setup_ui", fake_setup)
    monkeypatch.setattr(sys, "argv", ["arena-agent", "--setup"])

    assert agent_main.main() == 0
    assert config.first_run_done is True
