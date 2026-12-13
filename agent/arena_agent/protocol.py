from __future__ import annotations

import time

from . import __version__, rustdesk, system_info


def hello(config) -> dict:
    info = system_info.system_payload()
    return {
        "type": "hello",
        "payload": {
            "agentId": config.agent_id,
            "name": config.name or info["hostname"],
            "hostname": info["hostname"],
            "ip": info["ip"],
            "mac": info["mac"],
            "version": __version__,
            "platform": info["platform"],
            "os": info["os"],
            "rustDeskId": rustdesk.get_id(),
        },
    }


def metrics(payload: dict) -> dict:
    return {"type": "metrics", "ts": int(time.time() * 1000), "payload": payload}


def command_result(request_id: str, ok: bool, data=None, error: str | None = None, code: str | None = None) -> dict:
    message = {"type": "command:result", "requestId": request_id, "ok": bool(ok)}
    if data is not None:
        message["data"] = data
    if error:
        message["error"] = str(error)
    if code:
        message["code"] = code
    return message


def screen_frame(request_id: str, data_b64: str, width: int, height: int) -> dict:
    return {
        "type": "screen:frame",
        "requestId": request_id,
        "data": data_b64,
        "width": int(width),
        "height": int(height),
        "ts": int(time.time() * 1000),
    }


def file_chunk(request_id: str, data_b64: str) -> dict:
    return {"type": "file:chunk", "requestId": request_id, "data": data_b64}
