from __future__ import annotations

import asyncio
import json
from pathlib import Path

import websockets

from . import protocol
from .remote import ScreenStreamer


async def _send(ws, message: dict) -> None:
    await ws.send(json.dumps(message, ensure_ascii=False))


async def _handle_command(ws, message: dict, streamer: ScreenStreamer, logger) -> None:
    request_id = str(message.get("requestId") or "")
    action = message.get("action") or ""
    payload = message.get("payload") or {}
    if action == "screen:start":
        info = streamer.start(
            request_id,
            quality=payload.get("quality", 60),
            fps=payload.get("fps", 8),
            max_width=payload.get("maxWidth", 1600),
        )
        if info.get("ok") is False:
            await _send(ws, protocol.command_result(request_id, False, error=info.get("error") or "Экран недоступен"))
        else:
            await _send(ws, protocol.command_result(request_id, True, info))
        return
    if action == "screen:stop":
        streamer.stop()
        await _send(ws, protocol.command_result(request_id, True, {"stopped": True}))
        return
    if action == "remote:input":
        kind = str(payload.get("kind") or "")
        result = streamer.handle_input(payload)
        if request_id:
            await _send(ws, protocol.command_result(request_id, bool(result.get("ok")), error=result.get("error")))
        elif not result.get("ok"):
            logger("warn", f"Ввод не выполнен ({kind or 'unknown'}): {result.get('error')}")
        elif kind and kind != "mouse_move":
            logger("info", f"Сессия получила ввод: {kind}")
        return
    await _send(ws, protocol.command_result(request_id, False, error=f"Неизвестная команда сессии: {action}"))


async def run_session_helper(config, config_dir: Path, logger) -> None:
    """Run inside the logged-in user session and relay screen/input to the system agent."""
    session_path = Path(config_dir) / "session.json"
    backoff = 1.0
    logger("info", "Интерактивная сессия агента запущена")
    while True:
        try:
            session = json.loads(session_path.read_text(encoding="utf-8-sig"))
            port = int(session.get("port") or 0)
            token = str(session.get("token") or "")
            if port < 10001 or not token:
                raise RuntimeError("Локальный канал агента ещё не готов")
            async with websockets.connect(
                f"ws://127.0.0.1:{port}/",
                max_size=128 * 1024 * 1024,
                ping_interval=20,
                ping_timeout=20,
                open_timeout=5,
            ) as ws:
                await _send(ws, {"type": "helper:hello", "token": token})
                ready = json.loads(await asyncio.wait_for(ws.recv(), timeout=5))
                if ready.get("type") != "helper:ready":
                    raise RuntimeError("Системный агент отклонил подключение сессии")
                loop = asyncio.get_running_loop()
                streamer = ScreenStreamer(
                    lambda request_id, data, width, height: asyncio.run_coroutine_threadsafe(
                        _send(ws, protocol.screen_frame(request_id, data, width, height)),
                        loop,
                    ),
                    logger,
                )
                logger("info", "Сессия подключена к системному агенту")
                backoff = 1.0
                try:
                    async for raw in ws:
                        try:
                            message = json.loads(raw)
                        except (TypeError, ValueError):
                            continue
                        if message.get("type") == "command":
                            await _handle_command(ws, message, streamer, logger)
                finally:
                    streamer.stop()
        except asyncio.CancelledError:
            raise
        except Exception as exc:
            logger("warn", f"Сессия ждёт системный агент: {exc}")
            await asyncio.sleep(backoff)
            backoff = min(10.0, backoff * 1.5)
