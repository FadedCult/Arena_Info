import { useCallback, useEffect, useRef, useState } from "react";
import { fetchState, openAdminSocket } from "./api";
import { makeDemoState } from "./demo";
import type { AdminSocket, ArenaState } from "./types";

export function useArenaState() {
  const [state, setState] = useState<ArenaState | null>(null);
  const [connected, setConnected] = useState(false);
  const [fallback, setFallback] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const socketRef = useRef<AdminSocket | null>(null);

  const load = useCallback(async () => {
    try {
      const next = await fetchState();
      setState(next);
      setError(null);
      setFallback(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Нет связи с локальным сервером");
      setState((current) => current || makeDemoState());
      setFallback(true);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    let retryTimer: number | undefined;
    load();

    const connect = async () => {
      try {
        const socket = await openAdminSocket((message) => {
          if (message.type === "state") {
            setState(message.payload as ArenaState);
            setConnected(true);
            setFallback(false);
          }
        });
        if (cancelled) {
          socket.close();
          return;
        }
        socketRef.current = socket;
        setConnected(true);
      } catch {
        if (!cancelled) retryTimer = window.setTimeout(connect, 3000);
      }
    };
    connect();

    const poll = window.setInterval(load, 5000);
    return () => {
      cancelled = true;
      window.clearInterval(poll);
      if (retryTimer) window.clearTimeout(retryTimer);
      socketRef.current?.close();
      socketRef.current = null;
    };
  }, [load]);

  return { state, connected, fallback, error, refresh: load };
}

export function useAdminSocket(onMessage: (message: any) => void) {
  const callbackRef = useRef(onMessage);
  callbackRef.current = onMessage;
  const socketRef = useRef<AdminSocket | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let cancelled = false;
    openAdminSocket((message) => callbackRef.current(message))
      .then((socket) => {
        if (cancelled) {
          socket.close();
          return;
        }
        socketRef.current = socket;
        setReady(true);
      })
      .catch(() => setReady(false));
    return () => {
      cancelled = true;
      socketRef.current?.close();
      socketRef.current = null;
      setReady(false);
    };
  }, []);

  return {
    ready,
    send: (message: unknown) => socketRef.current?.send(message),
  };
}
