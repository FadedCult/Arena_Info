from __future__ import annotations

import asyncio
import json
from types import SimpleNamespace

from arena_agent.session_bridge import SessionBridge


def test_send_input_is_wrapped_as_command_for_session_helper(tmp_path):
    sent: list[dict] = []

    class FakeHelper:
        async def send(self, raw):
            sent.append(json.loads(raw))

    config = SimpleNamespace(session_port=17011)
    bridge = SessionBridge(config, tmp_path, lambda *_args: None)
    bridge._helper = FakeHelper()

    result = asyncio.run(bridge.send_input({"kind": "key", "key": "a", "action": "down"}))

    assert result == {"ok": True}
    assert sent == [
        {
            "type": "command",
            "action": "remote:input",
            "payload": {"kind": "key", "key": "a", "action": "down"},
        }
    ]
