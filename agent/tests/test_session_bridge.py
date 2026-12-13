import asyncio
import json

import websockets

from arena_agent.config import AgentConfig
from arena_agent.session_bridge import SessionBridge


def test_session_bridge_relays_commands_and_frames(tmp_path):
    async def scenario():
        frames = []
        config = AgentConfig(session_port=19011)
        bridge = SessionBridge(config, tmp_path, lambda *args: frames.append(args))
        assert await bridge.start() is True
        session = json.loads((tmp_path / "session.json").read_text(encoding="utf-8"))
        assert session["port"] >= 10001
        assert session["token"]

        async with websockets.connect(f"ws://127.0.0.1:{session['port']}/") as ws:
            await ws.send(json.dumps({"type": "helper:hello", "token": session["token"]}))
            ready = json.loads(await ws.recv())
            assert ready["type"] == "helper:ready"

            async def helper():
                message = json.loads(await ws.recv())
                assert message["type"] == "command"
                assert message["action"] == "screen:start"
                await ws.send(
                    json.dumps(
                        {
                            "type": "command:result",
                            "requestId": message["requestId"],
                            "ok": True,
                            "data": {"quality": 60, "fps": 8},
                        }
                    )
                )
                await ws.send(
                    json.dumps(
                        {
                            "type": "screen:frame",
                            "requestId": message["requestId"],
                            "data": "abc",
                            "width": 640,
                            "height": 360,
                        }
                    )
                )

            task = asyncio.create_task(helper())
            result = await bridge.start_stream("r1", 60, 8, 1600)
            assert result["ok"] is True
            assert result["quality"] == 60
            await asyncio.wait_for(task, timeout=2)
            await asyncio.sleep(0.05)
            assert frames == [("r1", "abc", 640, 360)]

        await bridge.stop()

    asyncio.run(scenario())
