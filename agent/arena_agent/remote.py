from __future__ import annotations

import io
import threading
import time
from typing import Callable


def normalize_stream_options(quality=60, fps=8, max_width=1600) -> tuple[int, int, int]:
    return (
        max(20, min(100, int(quality or 60))),
        max(1, min(60, int(fps or 8))),
        max(640, min(3840, int(max_width or 1600))),
    )


KEY_MAP = {
    "Enter": "enter",
    "Escape": "esc",
    "Backspace": "backspace",
    "Tab": "tab",
    "Space": "space",
    "ArrowUp": "up",
    "ArrowDown": "down",
    "ArrowLeft": "left",
    "ArrowRight": "right",
    "Delete": "delete",
    "Insert": "insert",
    "Home": "home",
    "End": "end",
    "PageUp": "pageup",
    "PageDown": "pagedown",
    "ShiftLeft": "shift",
    "ShiftRight": "shift",
    "ControlLeft": "ctrl",
    "ControlRight": "ctrl",
    "AltLeft": "alt",
    "AltRight": "alt",
    "MetaLeft": "win",
    "MetaRight": "win",
    "CapsLock": "capslock",
    "PrintScreen": "printscreen",
}


def translate_key(key: str = "", code: str = "") -> str:
    if code:
        if code.startswith("Key") and len(code) == 4:
            return code[-1].lower()
        if code.startswith("Digit") and len(code) == 6:
            return code[-1]
        if code.startswith("Numpad"):
            return code.replace("Numpad", "").lower()
        if code in KEY_MAP:
            return KEY_MAP[code]
        if code.startswith("F") and code[1:].isdigit():
            return code.lower()
    if key in KEY_MAP:
        return KEY_MAP[key]
    if len(key) == 1:
        return key.lower()
    return (key or "").lower()


class ScreenStreamer:
    def __init__(self, send_frame: Callable[[str, str, int, int], None], logger=None):
        self._send_frame = send_frame
        self._logger = logger or (lambda *args, **kwargs: None)
        self._thread: threading.Thread | None = None
        self._stop = threading.Event()
        self._request_id = ""
        self._quality = 60
        self._fps = 8
        self._max_width = 1600

    @property
    def running(self) -> bool:
        return bool(self._thread and self._thread.is_alive())

    def start(self, request_id: str, quality: int = 60, fps: int = 8, max_width: int = 1600):
        try:
            import mss  # noqa: F401
            from PIL import Image  # noqa: F401
        except Exception as exc:
            self._logger("error", f"Удалённый экран недоступен: {exc}")
            return {"ok": False, "error": "Для удалённого экрана нужны пакеты mss и Pillow"}
        self.stop()
        self._request_id = request_id
        self._quality, self._fps, self._max_width = normalize_stream_options(quality, fps, max_width)
        self._stop = threading.Event()
        self._thread = threading.Thread(target=self._loop, name="arena-screen", daemon=True)
        self._thread.start()
        return {"quality": self._quality, "fps": self._fps, "maxWidth": self._max_width}

    def stop(self):
        if self._thread:
            self._stop.set()
            self._thread.join(timeout=2)
            self._thread = None
        return {"stopped": True}

    def _loop(self):
        try:
            import mss
            from PIL import Image
        except Exception as exc:
            self._logger("error", f"Удалённый экран недоступен: {exc}")
            return
        try:
            with mss.mss() as sct:
                monitor = sct.monitors[1] if len(sct.monitors) > 1 else sct.monitors[0]
                interval = 1.0 / self._fps
                while not self._stop.is_set():
                    started = time.monotonic()
                    shot = sct.grab(monitor)
                    image = Image.frombytes("RGB", shot.size, shot.rgb)
                    width, height = image.size
                    if width > self._max_width:
                        ratio = self._max_width / width
                        image = image.resize((self._max_width, int(height * ratio)))
                        width, height = image.size
                    buffer = io.BytesIO()
                    image.save(buffer, format="JPEG", quality=self._quality, optimize=False)
                    import base64

                    payload = base64.b64encode(buffer.getvalue()).decode("ascii")
                    self._send_frame(self._request_id, payload, width, height)
                    elapsed = time.monotonic() - started
                    self._stop.wait(max(0.0, interval - elapsed))
        except Exception as exc:
            self._logger("error", f"Поток экрана остановлен: {exc}")

    def handle_input(self, event: dict) -> dict:
        try:
            import pyautogui
        except Exception as exc:
            return {"ok": False, "error": f"Ввод недоступен: {exc}"}
        pyautogui.FAILSAFE = False
        kind = event.get("kind")
        try:
            size = pyautogui.size()
            before = pyautogui.position()
            if kind == "mouse_move":
                x, y = self._point(event)
                pyautogui.moveTo(x, y, duration=0)
                now = time.monotonic()
                if now - getattr(self, "_last_move_log", 0) >= 1.0:
                    self._last_move_log = now
                    self._logger("info", f"PyAutoGUI mouse_move -> {x},{y}; screen={size}; cursor={pyautogui.position()}")
            elif kind == "mouse_button":
                button = event.get("button") or "left"
                if event.get("action") == "up":
                    pyautogui.mouseUp(button=button)
                else:
                    pyautogui.mouseDown(button=button)
                self._logger("info", f"PyAutoGUI mouse_button {button} {event.get('action') or 'down'}; cursor={pyautogui.position()}")
            elif kind == "wheel":
                pyautogui.scroll(int(event.get("deltaY") or 0))
                self._logger("info", f"PyAutoGUI wheel {event.get('deltaY')}; cursor={pyautogui.position()}")
            elif kind == "key":
                key = translate_key(event.get("key", ""), event.get("code", ""))
                if not key:
                    return {"ok": True}
                action = event.get("action") or "press"
                if action == "down":
                    pyautogui.keyDown(key)
                elif action == "up":
                    pyautogui.keyUp(key)
                else:
                    pyautogui.press(key)
                self._logger("info", f"PyAutoGUI key {key} {action}; cursor={pyautogui.position()}")
            elif kind == "text":
                pyautogui.write(str(event.get("text") or ""), interval=0.01)
                self._logger("info", f"PyAutoGUI text ({len(str(event.get('text') or ''))} chars); cursor={pyautogui.position()}")
            elif kind == "hotkey":
                keys = [translate_key(k, "") for k in event.get("keys") or []]
                keys = [k for k in keys if k]
                if keys:
                    pyautogui.hotkey(*keys)
                self._logger("info", f"PyAutoGUI hotkey {keys}; cursor={pyautogui.position()}")
            else:
                return {"ok": False, "error": f"Неизвестный тип ввода: {kind}"}
            after = pyautogui.position()
            if before != after and kind != "mouse_move":
                self._logger("info", f"PyAutoGUI cursor {before} -> {after}")
            return {"ok": True}
        except Exception as exc:
            return {"ok": False, "error": str(exc)}

    def _point(self, event: dict) -> tuple[int, int]:
        try:
            import pyautogui

            width, height = pyautogui.size()
        except Exception:
            width, height = 1920, 1080
        x = float(event.get("x") or 0)
        y = float(event.get("y") or 0)
        if 0 <= x <= 1 and 0 <= y <= 1:
            x *= width
            y *= height
        return int(max(0, min(width - 1, x))), int(max(0, min(height - 1, y)))
