from __future__ import annotations

import asyncio
import json
import os
import secrets
import sys
import tempfile
import time
import uuid
from pathlib import Path

import websockets


class SessionBridge:
    """Loopback channel between the system agent and the interactive-session helper."""

    def __init__(self, config, config_dir: Path, send_frame, logger=None):
        self.config = config
        self.config_dir = Path(config_dir)
        self.send_frame = send_frame
        self.logger = logger or (lambda level, message, meta=None: None)
        self._helper = None
        self._server = None
        self._pending: dict[str, asyncio.Future] = {}
        self._send_lock = asyncio.Lock()
        self._helper_ready = asyncio.Event()
        self._last_launch = 0.0
        self._stopping = False
        self._port = 0
        self._token = secrets.token_urlsafe(32)

    @property
    def helper_connected(self) -> bool:
        return self._helper is not None

    async def start(self) -> bool:
        self.config_dir.mkdir(parents=True, exist_ok=True)
        base_port = min(65535, max(10001, int(self.config.session_port or 17011)))
        for offset in range(20):
            port = base_port + offset
            if port > 65535:
                break
            try:
                self._server = await websockets.serve(
                    self._handle_helper,
                    "127.0.0.1",
                    port,
                    max_size=128 * 1024 * 1024,
                    ping_interval=20,
                    ping_timeout=20,
                )
                self._port = port
                break
            except OSError:
                continue
        if self._server is None:
            self.logger("error", "Не удалось открыть локальный канал для интерактивной сессии")
            return False
        self._write_session()
        self.logger("info", f"Локальный канал интерактивной сессии: 127.0.0.1:{self._port}")
        return True

    async def stop(self) -> None:
        self._stopping = True
        helper = self._helper
        self._helper = None
        self._helper_ready.clear()
        if helper is not None:
            try:
                await helper.close()
            except Exception:
                pass
        if self._server is not None:
            self._server.close()
            try:
                await self._server.wait_closed()
            except Exception:
                pass
            self._server = None
        self._fail_pending("Агент остановлен")
        try:
            self.config_dir.joinpath("session.json").unlink(missing_ok=True)
        except OSError:
            pass

    def _write_session(self) -> None:
        fd, tmp = tempfile.mkstemp(prefix="session-", suffix=".json", dir=str(self.config_dir))
        try:
            with os.fdopen(fd, "w", encoding="utf-8") as handle:
                json.dump(
                    {
                        "port": self._port,
                        "token": self._token,
                        "pid": os.getpid(),
                        "updatedAt": int(time.time() * 1000),
                    },
                    handle,
                    ensure_ascii=False,
                    indent=2,
                )
            os.replace(tmp, self.config_dir / "session.json")
            try:
                os.chmod(self.config_dir / "session.json", 0o600)
            except OSError:
                pass
        finally:
            if os.path.exists(tmp):
                os.unlink(tmp)

    async def _handle_helper(self, ws) -> None:
        authenticated = False
        try:
            async for raw in ws:
                try:
                    message = json.loads(raw)
                except (TypeError, ValueError):
                    continue
                if not authenticated:
                    if message.get("type") != "helper:hello" or not secrets.compare_digest(
                        str(message.get("token") or ""), self._token
                    ):
                        await ws.close(1008, "unauthorized")
                        return
                    authenticated = True
                    self._helper = ws
                    self.logger("info", "Интерактивная сессия подключена к агенту")
                    await ws.send(json.dumps({"type": "helper:ready"}, ensure_ascii=False))
                    self._helper_ready.set()
                    continue

                kind = message.get("type")
                if kind == "screen:frame":
                    try:
                        self.send_frame(
                            str(message.get("requestId") or ""),
                            str(message.get("data") or ""),
                            int(message.get("width") or 0),
                            int(message.get("height") or 0),
                        )
                    except Exception:
                        pass
                elif kind == "command:result":
                    request_id = str(message.get("requestId") or "")
                    future = self._pending.pop(request_id, None)
                    if future is not None and not future.done():
                        future.set_result(message)
                elif kind == "helper:log":
                    self.logger("info", f"Сессия: {message.get('message') or ''}")
        except Exception:
            # A helper disappearing during logoff/relog is expected.
            pass
        finally:
            if self._helper is ws:
                self._helper = None
                self._helper_ready.clear()
                self._fail_pending("Интерактивная сессия Windows отключилась")
                if not self._stopping:
                    self.logger("warn", "Интерактивная сессия отключилась; мониторинг продолжает работать")

    def _fail_pending(self, error: str) -> None:
        pending = list(self._pending.values())
        self._pending.clear()
        for future in pending:
            if not future.done():
                future.set_result({"ok": False, "error": error})

    async def _send_helper(self, message: dict) -> None:
        helper = self._helper
        if helper is None:
            raise RuntimeError("Интерактивная сессия Windows не подключена")
        async with self._send_lock:
            await helper.send(json.dumps(message, ensure_ascii=False))

    async def _launch_helper_task(self) -> None:
        if not sys.platform.startswith("win"):
            return
        now = time.monotonic()
        if now - self._last_launch < 5.0:
            return
        self._last_launch = now
        try:
            proc = await asyncio.create_subprocess_exec(
                "schtasks.exe",
                "/Run",
                "/TN",
                "ArenaInfoAgentSession",
                stdout=asyncio.subprocess.DEVNULL,
                stderr=asyncio.subprocess.DEVNULL,
            )
            await asyncio.wait_for(proc.wait(), timeout=5)
        except Exception as exc:
            self.logger("warn", f"Не удалось запустить интерактивную сессию: {exc}")

    async def ensure_helper(self, timeout: float = 4.0) -> bool:
        if self._helper is not None:
            return True
        await self._launch_helper_task()
        try:
            await asyncio.wait_for(self._helper_ready.wait(), timeout=timeout)
        except asyncio.TimeoutError:
            return False
        return self._helper is not None

    async def command(
        self, action: str, payload: dict, timeout: float = 15.0, request_id: str | None = None
    ) -> dict:
        if not await self.ensure_helper():
            return {
                "ok": False,
                "error": "Интерактивная сессия Windows не запущена. Войдите в систему на игровом ПК.",
            }
        request_id = request_id or uuid.uuid4().hex
        future = asyncio.get_running_loop().create_future()
        self._pending[request_id] = future
        try:
            await self._send_helper(
                {
                    "type": "command",
                    "requestId": request_id,
                    "action": action,
                    "payload": payload or {},
                }
            )
            result = await asyncio.wait_for(future, timeout=timeout)
            return result if isinstance(result, dict) else {"ok": False, "error": "Некорректный ответ сессии"}
        except asyncio.TimeoutError:
            self._pending.pop(request_id, None)
            return {"ok": False, "error": "Интерактивная сессия не ответила вовремя"}
        except Exception as exc:
            self._pending.pop(request_id, None)
            return {"ok": False, "error": str(exc)}

    async def start_stream(self, request_id: str, quality: int, fps: int, max_width: int) -> dict:
        result = await self.command(
            "screen:start",
            {"requestId": request_id, "quality": quality, "fps": fps, "maxWidth": max_width},
            timeout=20,
            request_id=request_id,
        )
        if not result.get("ok"):
            return {"ok": False, "error": result.get("error") or "Удалённый экран недоступен"}
        data = result.get("data") if isinstance(result.get("data"), dict) else {}
        return {"ok": True, **data}

    async def stop_stream(self) -> None:
        if self._helper is None:
            return
        try:
            await self.command("screen:stop", {}, timeout=5)
        except Exception:
            pass

    async def send_input(self, payload: dict) -> dict:
        if not await self.ensure_helper():
            return {"ok": False, "error": "Интерактивная сессия Windows не запущена"}
        try:
            await self._send_helper(
                {
                    "type": "command",
                    "action": "remote:input",
                    "payload": payload or {},
                }
            )
            return {"ok": True}
        except Exception as exc:
            return {"ok": False, "error": str(exc)}
