import type { AdminSocket, ArenaState, LogsResponse, SettingsResponse } from "./types";

type DesktopBridge = {
  getConfig: () => Promise<{ backendUrl: string; isElectron: boolean; version: string; platform: string }>;
};

declare global {
  interface Window {
    arenaDesktop?: DesktopBridge;
  }
}

let basePromise: Promise<string> | null = null;

export function resolveApiBase(): Promise<string> {
  if (!basePromise) {
    basePromise = (async () => {
      try {
        const config = await window.arenaDesktop?.getConfig?.();
        if (config?.backendUrl) return config.backendUrl.replace(/\/$/, "");
      } catch {
        // Browser development uses the Vite proxy.
      }
      return "";
    })();
  }
  return basePromise;
}

export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const base = await resolveApiBase();
  const headers = new Headers(init.headers || {});
  if (init.body && !(init.body instanceof Blob) && !(init.body instanceof ArrayBuffer) && !headers.has("content-type")) {
    headers.set("content-type", "application/json");
  }
  const response = await fetch(`${base}${path}`, { ...init, headers });
  const contentType = response.headers.get("content-type") || "";
  if (!response.ok) {
    let message = `HTTP ${response.status}`;
    if (contentType.includes("application/json")) {
      const body = await response.json().catch(() => null);
      message = body?.error || message;
    } else {
      message = (await response.text().catch(() => message)) || message;
    }
    throw new Error(message);
  }
  if (contentType.includes("application/json")) return (await response.json()) as T;
  return (await response.text()) as T;
}

export function fetchState() {
  return api<ArenaState>("/api/state");
}

export function fetchSettings() {
  return api<SettingsResponse>("/api/settings");
}

export function updateSettings(patch: Record<string, unknown>) {
  return api<{ ok: boolean; settings: SettingsResponse }>("/api/settings", {
    method: "PUT",
    body: JSON.stringify(patch),
  });
}

export function fetchLogs(params: Record<string, string | number | undefined>) {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== "") search.set(key, String(value));
  }
  return api<LogsResponse>(`/api/logs?${search.toString()}`);
}

export function fetchLogDays() {
  return api<{ days: string[]; today: string }>("/api/logs/days");
}

export async function openAdminSocket(onMessage: (message: any) => void): Promise<AdminSocket> {
  const base = await resolveApiBase();
  const url = base
    ? `${base.replace(/^http/, "ws")}/ws/admin`
    : `${window.location.protocol === "https:" ? "wss" : "ws"}://${window.location.host}/ws/admin`;
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(url);
    let opened = false;
    socket.addEventListener("message", (event) => {
      try {
        onMessage(JSON.parse(String(event.data)));
      } catch {
        // Ignore malformed frames.
      }
    });
    socket.addEventListener("open", () => {
      opened = true;
      resolve({
        send(message: unknown) {
          if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
        },
        close() {
          try {
            socket.close();
          } catch {
            // already closed
          }
        },
      });
    });
    socket.addEventListener("error", () => {
      if (!opened) reject(new Error("Не удалось подключиться к локальному серверу"));
    });
    socket.addEventListener("close", () => {
      if (!opened) reject(new Error("Локальный сервер закрыл соединение"));
    });
  });
}

export async function sendCommand(computerId: string, action: "reboot" | "shutdown") {
  return api<{ ok: boolean; error?: string }>(`/api/computers/${encodeURIComponent(computerId)}/command`, {
    method: "POST",
    body: JSON.stringify({ action }),
  });
}

export async function startRemote(computerId: string, options: { quality: number; fps: number; maxWidth: number }) {
  return api<{ ok: boolean }>(`/api/computers/${encodeURIComponent(computerId)}/remote/start`, {
    method: "POST",
    body: JSON.stringify(options),
  });
}

export async function stopRemote(computerId: string) {
  return api<{ ok: boolean }>(`/api/computers/${encodeURIComponent(computerId)}/remote/stop`, {
    method: "POST",
    body: "{}",
  });
}

export async function renameComputer(computerId: string, name: string) {
  return api<{ ok: boolean }>(`/api/computers/${encodeURIComponent(computerId)}`, {
    method: "PATCH",
    body: JSON.stringify({ name }),
  });
}

export async function mapSmartShellHost(computerId: string, smartShellHostId: number | null) {
  return api<{ ok: boolean }>(`/api/computers/${encodeURIComponent(computerId)}`, {
    method: "PATCH",
    body: JSON.stringify({ smartShellHostId }),
  });
}

export async function downloadFile(computerId: string, path: string, name: string) {
  const base = await resolveApiBase();
  const response = await fetch(`${base}/api/computers/${encodeURIComponent(computerId)}/files/download?path=${encodeURIComponent(path)}`);
  if (!response.ok) {
    const message = await response.json().catch(() => ({ error: `HTTP ${response.status}` }));
    throw new Error(message.error || "Не удалось скачать файл");
  }
  const blob = await response.blob();
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = name;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export async function uploadFile(computerId: string, targetPath: string, file: File) {
  const base = await resolveApiBase();
  const response = await fetch(`${base}/api/computers/${encodeURIComponent(computerId)}/files/upload`, {
    method: "POST",
    headers: { "x-file-path": encodeURIComponent(targetPath) },
    body: file,
  });
  if (!response.ok) {
    const message = await response.json().catch(() => ({ error: `HTTP ${response.status}` }));
    throw new Error(message.error || "Не удалось загрузить файл");
  }
  return response.json();
}
