from __future__ import annotations

import asyncio
import json
import time

import websockets

from . import protocol
from .files import delete as delete_path
from .files import download as download_path
from .files import cleanup_paths, list_dir, open_path, upload as upload_path
from .metrics import MetricsCollector
from .power import reboot, shutdown
from .session_bridge import SessionBridge


class AgentClient:
    def __init__(self, config, logger=None, config_dir=None):
        self.config = config
        self.logger = logger or (lambda level, message, meta=None: None)
        self.collector = MetricsCollector()
        self.bridge = SessionBridge(config, config_dir or ".", self._send_frame, self.logger)
        self.ws = None
        self.loop: asyncio.AbstractEventLoop | None = None
        self._send_lock = asyncio.Lock()
        self._stopping = False
        self._interval = max(1.0, float(config.telemetry_interval_sec or 2.0))

    async def _send(self, message: dict):
        ws = self.ws
        if ws is None:
            raise RuntimeError("Нет соединения с админским сервером")
        async with self._send_lock:
            await ws.send(json.dumps(message, ensure_ascii=False))

    def _safe_error(self, exc: Exception) -> str:
        text = str(exc)
        if self.config.key:
            text = text.replace(self.config.key, "[redacted]")
        return text

    def _send_frame(self, request_id: str, data_b64: str, width: int, height: int):
        if not self.loop or not self.ws:
            return
        try:
            asyncio.run_coroutine_threadsafe(
                self._send(protocol.screen_frame(request_id, data_b64, width, height)),
                self.loop,
            )
        except Exception:
            pass

    async def run_forever(self):
        try:
            await self.bridge.start()
        except Exception as exc:
            self.logger("error", f"Локальный канал сессии не запущен: {exc}")
        delay = 2.0
        try:
            while not self._stopping:
                try:
                    await self._connect_once()
                    delay = 2.0
                except asyncio.CancelledError:
                    raise
                except Exception as exc:
                    self.logger("warn", f"Нет связи с сервером: {self._safe_error(exc)}")
                    await asyncio.sleep(delay)
                    delay = min(30.0, delay * 1.7)
        finally:
            await self.bridge.stop()

    async def _connect_once(self):
        if not self.config.key:
            raise RuntimeError("Не задан ключ агента. Запустите настройку агента.")
        self.logger("info", f"Подключение к {self.config.server_url}")
        async with websockets.connect(
            self.config.ws_url,
            ping_interval=20,
            ping_timeout=20,
            close_timeout=5,
            max_size=128 * 1024 * 1024,
            open_timeout=10,
        ) as ws:
            self.ws = ws
            self.loop = asyncio.get_running_loop()
            await self._send(protocol.hello(self.config))
            self.logger("info", "Агент подключён")
            sender = asyncio.create_task(self._telemetry_loop())
            try:
                await self._receive_loop(ws)
            finally:
                sender.cancel()
                try:
                    await sender
                except (asyncio.CancelledError, Exception):
                    pass
                await self.bridge.stop_stream()
                self.ws = None
                self.logger("warn", "Соединение с админским сервером закрыто")

    async def _telemetry_loop(self):
        while self.ws is not None:
            started = time.monotonic()
            try:
                payload = await asyncio.get_running_loop().run_in_executor(None, self.collector.collect)
                await self._send(protocol.metrics(payload))
            except asyncio.CancelledError:
                raise
            except Exception as exc:
                self.logger("error", f"Ошибка сбора метрик: {self._safe_error(exc)}")
            elapsed = time.monotonic() - started
            await asyncio.sleep(max(0.2, self._interval - elapsed))

    async def _receive_loop(self, ws):
        async for raw in ws:
            try:
                message = json.loads(raw)
            except (TypeError, ValueError):
                continue
            kind = message.get("type")
            if kind == "welcome":
                interval = (message.get("payload") or {}).get("telemetryIntervalSec")
                if interval:
                    self._interval = max(1.0, float(interval))
            elif kind == "command":
                asyncio.create_task(self._handle_command(message))
            elif kind == "ping":
                await self._send({"type": "pong", "ts": int(time.time() * 1000)})

    async def _handle_command(self, message: dict):
        request_id = message.get("requestId") or ""
        action = message.get("action") or ""
        payload = message.get("payload") or {}
        try:
            if action == "power:reboot":
                await self._send(protocol.command_result(request_id, True, {"scheduled": True}))
                await asyncio.sleep(0.6)
                reboot(int(payload.get("delay") or 0))
                return
            if action == "power:shutdown":
                await self._send(protocol.command_result(request_id, True, {"scheduled": True}))
                await asyncio.sleep(0.6)
                shutdown(int(payload.get("delay") or 0))
                return
            if action == "screen:start":
                info = await self.bridge.start_stream(
                    request_id,
                    quality=payload.get("quality", 60),
                    fps=payload.get("fps", 8),
                    max_width=payload.get("maxWidth", 1600),
                )
                if info.get("ok") is False:
                    await self._send(protocol.command_result(request_id, False, error=info.get("error") or "Экран недоступен"))
                else:
                    await self._send(protocol.command_result(request_id, True, info))
                return
            if action == "screen:stop":
                await self.bridge.stop_stream()
                await self._send(protocol.command_result(request_id, True, {"stopped": True}))
                return
            if action == "remote:input":
                kind = str(payload.get("kind") or "")
                if kind and kind != "mouse_move":
                    self.logger("info", f"Ввод с админки: {kind}")
                result = await self.bridge.send_input(payload)
                if not result.get("ok"):
                    self.logger("warn", f"Ввод не выполнен ({kind or 'unknown'}): {result.get('error')}")
                return
            if action == "files:list":
                result = await asyncio.get_running_loop().run_in_executor(None, list_dir, payload.get("path"))
                await self._send(protocol.command_result(request_id, True, result))
                return
            if action == "files:download":
                result = await asyncio.get_running_loop().run_in_executor(None, download_path, payload.get("path", ""))
                await self._send(protocol.command_result(request_id, True, result))
                return
            if action == "files:upload":
                result = await asyncio.get_running_loop().run_in_executor(
                    None, upload_path, payload.get("path", ""), payload.get("data", "")
                )
                await self._send(protocol.command_result(request_id, True, result))
                return
            if action == "files:delete":
                result = await asyncio.get_running_loop().run_in_executor(None, delete_path, payload.get("path", ""))
                await self._send(protocol.command_result(request_id, True, result))
                return
            if action == "files:open":
                result = await asyncio.get_running_loop().run_in_executor(None, open_path, payload.get("path"))
                await self._send(protocol.command_result(request_id, True, result))
                return
            if action == "cleanup:run":
                result = await asyncio.get_running_loop().run_in_executor(
                    None, cleanup_paths, payload.get("paths") or []
                )
                await self._send(protocol.command_result(request_id, True, result))
                return
            await self._send(protocol.command_result(request_id, False, error=f"Неизвестная команда: {action}"))
        except Exception as exc:
            self.logger("error", f"Команда {action} не выполнена: {self._safe_error(exc)}")
            try:
                await self._send(protocol.command_result(request_id, False, error=self._safe_error(exc)))
            except Exception:
                pass

    def stop(self):
        self._stopping = True
        self.collector.close()
