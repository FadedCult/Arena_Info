from arena_agent.config import AgentConfig
from arena_agent.protocol import command_result, hello, metrics, screen_frame
from arena_agent.remote import translate_key


def test_hello_payload():
    cfg = AgentConfig(agent_id="agent-1", name="PC-01", server_url="http://127.0.0.1:17001", key="k")
    message = hello(cfg)
    assert message["type"] == "hello"
    assert message["payload"]["agentId"] == "agent-1"
    assert message["payload"]["name"] == "PC-01"
    assert message["payload"]["version"]


def test_command_messages():
    result = command_result("r1", False, error="boom", code="E1")
    assert result["type"] == "command:result"
    assert result["ok"] is False
    assert result["error"] == "boom"
    frame = screen_frame("r1", "abc", 100, 50)
    assert frame["type"] == "screen:frame"
    assert frame["width"] == 100
    assert metrics({"cpu": {}})["type"] == "metrics"


def test_translate_key():
    assert translate_key("", "KeyA") == "a"
    assert translate_key("", "Digit1") == "1"
    assert translate_key("Enter", "") == "enter"
    assert translate_key("ShiftLeft", "") == "shift"
    assert translate_key("a", "") == "a"
