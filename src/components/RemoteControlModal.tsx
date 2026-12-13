import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent } from "react";
import { startRemote, stopRemote } from "../lib/api";
import type { Pc, ScreenFrame } from "../lib/types";
import { useAdminSocket } from "../lib/useArena";
import { Modal } from "./Modal";

export function RemoteControlModal({
  pc,
  onClose,
  onToast,
}: {
  pc: Pc;
  onClose: () => void;
  onToast: (message: string, tone?: "info" | "error") => void;
}) {
  const [frame, setFrame] = useState<ScreenFrame | null>(null);
  const [status, setStatus] = useState<"starting" | "waiting" | "streaming" | "error">("starting");
  const [error, setError] = useState("");
  const [quality, setQuality] = useState(60);
  const [fps, setFps] = useState(8);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const surfaceRef = useRef<HTMLDivElement | null>(null);
  const lastMove = useRef(0);
  const startedRef = useRef(false);

  const { send, ready } = useAdminSocket((message) => {
    if (message.type === "screen:frame" && message.computerId === pc.id) {
      setFrame(message as ScreenFrame);
      setStatus("streaming");
    }
  });

  const begin = useCallback(
    async (nextQuality = quality, nextFps = fps) => {
      try {
        setStatus("starting");
        setError("");
        await startRemote(pc.id, { quality: nextQuality, fps: nextFps, maxWidth: 1920 });
        setStatus("waiting");
        startedRef.current = true;
      } catch (err) {
        setStatus("error");
        setError(err instanceof Error ? err.message : "Не удалось начать удалённое управление");
      }
    },
    [fps, pc.id, quality],
  );

  useEffect(() => {
    begin();
    return () => {
      if (startedRef.current) {
        send({ type: "screen:stop", computerId: pc.id });
        stopRemote(pc.id).catch(() => undefined);
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    surfaceRef.current?.focus();
  }, []);

  useEffect(() => {
    if (!frame) return;
    const timer = window.setTimeout(() => {
      if (status === "waiting") setStatus("streaming");
    }, 500);
    return () => window.clearTimeout(timer);
  }, [frame, status]);

  useEffect(() => {
    if (status !== "waiting") return;
    const timer = window.setTimeout(() => {
      setStatus("error");
      setError("Агент не прислал изображение. Проверьте, что на компьютере активен рабочий стол.");
    }, 15000);
    return () => window.clearTimeout(timer);
  }, [status]);

  const sendInput = (payload: Record<string, unknown>) => {
    if (!ready) return;
    send({ type: "input", computerId: pc.id, payload });
  };

  const pointFromEvent = (event: MouseEvent | PointerEvent) => {
    const image = imgRef.current;
    if (!image) return { x: 0, y: 0 };
    const rect = image.getBoundingClientRect();
    const naturalWidth = image.naturalWidth || frame?.width || 1920;
    const naturalHeight = image.naturalHeight || frame?.height || 1080;
    const scale = Math.min(rect.width / naturalWidth, rect.height / naturalHeight);
    const width = naturalWidth * scale;
    const height = naturalHeight * scale;
    const left = rect.left + (rect.width - width) / 2;
    const top = rect.top + (rect.height - height) / 2;
    return {
      x: Math.min(1, Math.max(0, (event.clientX - left) / width)),
      y: Math.min(1, Math.max(0, (event.clientY - top) / height)),
    };
  };

  const onMouseMove = (event: MouseEvent) => {
    const now = performance.now();
    if (now - lastMove.current < 30) return;
    lastMove.current = now;
    sendInput({ kind: "mouse_move", ...pointFromEvent(event) });
  };

  const onPointerDown = (event: PointerEvent) => {
    surfaceRef.current?.focus();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    const point = pointFromEvent(event);
    sendInput({ kind: "mouse_move", ...point });
    sendInput({ kind: "mouse_button", action: "down", button: event.button === 2 ? "right" : event.button === 1 ? "middle" : "left" });
  };

  const onPointerUp = (event: PointerEvent) => {
    sendInput({ kind: "mouse_button", action: "up", button: event.button === 2 ? "right" : event.button === 1 ? "middle" : "left" });
  };

  const onKey = (event: KeyboardEvent, action: "down" | "up") => {
    event.preventDefault();
    event.stopPropagation();
    if (event.key === "Escape" && action === "down") {
      onClose();
      return;
    }
    if (event.key === "F11") return;
    sendInput({ kind: "key", action, key: event.key, code: event.code });
  };

  const changeQuality = async (next: number) => {
    setQuality(next);
    await begin(next, fps);
  };

  const changeFps = async (next: number) => {
    setFps(next);
    await begin(quality, next);
  };

  return (
    <Modal
      title={`Удалённое управление — ${pc.name}`}
      subtitle={`${pc.ip || "IP не определён"} · ${status === "streaming" ? "поток активен" : status === "waiting" ? "ожидание изображения" : status === "starting" ? "запуск" : "ошибка"}`}
      onClose={onClose}
      className="remote-modal"
    >
      <div className="remote-toolbar">
        <span className={`remote-status ${status}`}>{status === "streaming" ? "LIVE" : status === "error" ? "ERROR" : "CONNECT"}</span>
        <label>
          Качество
          <select value={quality} onChange={(event) => changeQuality(Number(event.target.value))}>
            <option value={35}>35%</option>
            <option value={50}>50%</option>
            <option value={60}>60%</option>
            <option value={75}>75%</option>
            <option value={100}>100%</option>
          </select>
        </label>
        <label>
          FPS
          <select value={fps} onChange={(event) => changeFps(Number(event.target.value))}>
            <option value={5}>5</option>
            <option value={8}>8</option>
            <option value={12}>12</option>
            <option value={30}>30</option>
            <option value={60}>60</option>
          </select>
        </label>
        <button className="button ghost" type="button" onClick={() => surfaceRef.current?.requestFullscreen?.()}>
          На весь экран
        </button>
        <button className="button ghost" type="button" onClick={() => begin()}>
          Переподключить
        </button>
        <button className="button danger" type="button" onClick={onClose}>
          Завершить
        </button>
      </div>
      <div
        ref={surfaceRef}
        className="remote-surface"
        tabIndex={0}
        onMouseMove={onMouseMove}
        onPointerDown={onPointerDown}
        onPointerUp={onPointerUp}
        onContextMenu={(event) => event.preventDefault()}
        onWheel={(event) => {
          event.preventDefault();
          sendInput({ kind: "wheel", deltaY: -Math.sign(event.deltaY) * 3 });
        }}
        onKeyDown={(event) => onKey(event, "down")}
        onKeyUp={(event) => onKey(event, "up")}
      >
        {frame ? (
          <img ref={imgRef} src={`data:image/jpeg;base64,${frame.data}`} alt="Экран игрового компьютера" draggable={false} />
        ) : (
          <div className="remote-placeholder">
            <div className="remote-pulse" />
            <strong>{status === "error" ? "Не удалось получить изображение" : "Подключение к экрану…"}</strong>
            <span>{error || "Агент передаёт изображение по локальной сети"}</span>
          </div>
        )}
      </div>
      <p className="remote-hint">
        Мышь и клавиатура транслируются на компьютер. Для выхода нажмите «Завершить» или Esc.
      </p>
    </Modal>
  );
}
