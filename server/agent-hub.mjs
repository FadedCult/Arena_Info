import { WebSocketServer, WebSocket } from "ws";
import { isLoopback, parseUrl, timingSafeEqual, uuid } from "./util.mjs";

const AGENT_PATH = "/agent";
const ADMIN_PATH = "/ws/admin";

export function createAgentHub({ server, computerStore, settingsStore, logStore, buildState, onStateChange }) {
  const agentWss = new WebSocketServer({ noServer: true, maxPayload: 128 * 1024 * 1024 });
  const adminWss = new WebSocketServer({ noServer: true, maxPayload: 2 * 1024 * 1024 });
  const adminSockets = new Set();
  const pending = new Map();
  const connections = new Map();

  function agentKey() {
    return settingsStore.get().server.agentKey;
  }

  function authorized(req) {
    const url = parseUrl(req);
    const provided = url.searchParams.get("key") || req.headers["x-agent-key"] || "";
    const header = req.headers.authorization || "";
    const bearer = header.startsWith("Bearer ") ? header.slice(7) : "";
    const key = agentKey();
    return timingSafeEqual(provided, key) || timingSafeEqual(bearer, key);
  }

  function adminOriginAllowed(req) {
    const origin = req.headers.origin;
    if (!origin) return true;
    if (origin === "null" || origin === "file://" || origin.startsWith("file:///")) return false;
    try {
      const parsed = new URL(origin);
      if (parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost") return true;
    } catch {
      return false;
    }
    return Boolean(settingsStore.get().app.demo);
  }

  function adminAuthorized(req) {
    if (!adminOriginAllowed(req)) return false;
    if (isLoopback(req)) return true;
    if (!settingsStore.get().server.allowLanAdmin) return false;
    const url = parseUrl(req);
    const token = url.searchParams.get("token") || req.headers["x-admin-token"] || "";
    return timingSafeEqual(token, settingsStore.get().server.adminToken);
  }

  server.on("upgrade", (req, socket, head) => {
    const url = parseUrl(req);
    if (url.pathname === AGENT_PATH) {
      if (!authorized(req)) {
        socket.write("HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n");
        socket.destroy();
        return;
      }
      agentWss.handleUpgrade(req, socket, head, (ws) => agentWss.emit("connection", ws, req));
      return;
    }
    if (url.pathname === ADMIN_PATH) {
      // Admin traffic is normally loopback; token is still required when exposed on LAN.
      if (!adminAuthorized(req)) {
        socket.write("HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n");
        socket.destroy();
        return;
      }
      adminWss.handleUpgrade(req, socket, head, (ws) => adminWss.emit("connection", ws, req));
      return;
    }
    socket.destroy();
  });

  function send(ws, message) {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(message));
      return true;
    }
    return false;
  }

  function broadcast(message) {
    const payload = JSON.stringify(message);
    for (const ws of adminSockets) {
      if (ws.readyState === WebSocket.OPEN) ws.send(payload);
    }
  }

  function broadcastState() {
    broadcast({ type: "state", payload: buildState() });
  }

  function resolvePending(requestId, result) {
    const item = pending.get(requestId);
    if (!item) return;
    pending.delete(requestId);
    clearTimeout(item.timer);
    if (result.ok) item.resolve(result.data ?? true);
    else item.reject(Object.assign(new Error(result.error || "agent command failed"), { code: result.code }));
  }

  function request(computerId, action, payload = {}, timeoutMs = 15000) {
    const conn = connections.get(computerId);
    if (!conn || conn.ws.readyState !== WebSocket.OPEN) {
      return Promise.reject(new Error("Агент компьютера не подключён"));
    }
    const requestId = uuid();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(requestId);
        reject(new Error("Агент не ответил вовремя"));
      }, timeoutMs);
      pending.set(requestId, { resolve, reject, timer, computerId, chunks: [] });
      if (!send(conn.ws, { type: "command", requestId, action, payload })) {
        clearTimeout(timer);
        pending.delete(requestId);
        reject(new Error("Не удалось отправить команду агенту"));
      }
    });
  }

  agentWss.on("connection", (ws, req) => {
    ws.isAlive = true;
    ws.agentId = null;
    ws.on("error", () => {});
    const remoteIp = (req.socket.remoteAddress || "").replace(/^::ffff:/, "");
    const helloTimer = setTimeout(() => {
      if (!ws.agentId) ws.close(4000, "hello timeout");
    }, 10000);

    ws.on("pong", () => {
      ws.isAlive = true;
    });

    ws.on("message", (raw) => {
      let msg;
      try {
        msg = JSON.parse(raw.toString());
      } catch {
        return;
      }
      if (msg.type === "hello") {
        clearTimeout(helloTimer);
        const hello = msg.payload || msg;
        if (!hello.agentId) return ws.close(4001, "agentId required");
        const computer = computerStore.upsertHello(hello, remoteIp);
        ws.agentId = computer.id;
        const previous = connections.get(computer.id);
        if (previous && previous.ws !== ws) previous.ws.close(4002, "agent reconnected");
        connections.set(computer.id, { ws, computerId: computer.id, connectedAt: Date.now() });
        send(ws, {
          type: "welcome",
          payload: {
            computerId: computer.id,
            name: computer.name,
            serverTime: new Date().toISOString(),
            telemetryIntervalSec: settingsStore.get().server.telemetryIntervalSec,
          },
        });
        logStore.append({
          level: "info",
          category: "agent",
          action: "agent_connected",
          message: `Агент ${computer.name} подключился`,
          computerId: computer.id,
          computerName: computer.name,
          meta: { ip: remoteIp, version: hello.version },
        });
        onStateChange?.();
        return;
      }

      if (msg.type === "metrics") {
        if (!ws.agentId) return;
        computerStore.updateMetrics(ws.agentId, msg.payload || {});
        onStateChange?.();
        return;
      }

      if (msg.type === "command:result") {
        resolvePending(msg.requestId, msg);
        return;
      }

      if (msg.type === "file:chunk") {
        const item = pending.get(msg.requestId);
        if (item) item.chunks.push(Buffer.from(msg.data || "", "base64"));
        return;
      }

      if (msg.type === "screen:frame") {
        broadcast({
          type: "screen:frame",
          computerId: ws.agentId,
          requestId: msg.requestId,
          data: msg.data,
          width: msg.width,
          height: msg.height,
          ts: msg.ts || Date.now(),
        });
        return;
      }

      if (msg.type === "pong") {
        ws.isAlive = true;
      }
    });

    ws.on("close", () => {
      clearTimeout(helloTimer);
      if (!ws.agentId) return;
      if (connections.get(ws.agentId)?.ws !== ws) return;
      connections.delete(ws.agentId);
      const c = computerStore.setOnline(ws.agentId, false);
      if (c) {
        logStore.append({
          level: "warn",
          category: "agent",
          action: "agent_disconnected",
          message: `Агент ${c.name} отключился`,
          computerId: c.id,
          computerName: c.name,
        });
      }
      onStateChange?.();
    });
  });

  adminWss.on("connection", (ws) => {
    adminSockets.add(ws);
    ws.isAlive = true;
    ws.on("error", () => {});
    ws.on("pong", () => {
      ws.isAlive = true;
    });
    send(ws, { type: "state", payload: buildState() });
    ws.on("message", async (raw) => {
      let msg;
      try {
        msg = JSON.parse(raw.toString());
      } catch {
        return;
      }
      if (msg.type === "input" && msg.computerId) {
        const conn = connections.get(msg.computerId);
        if (conn) send(conn.ws, { type: "command", requestId: uuid(), action: "remote:input", payload: msg.payload || {} });
      }
      if (msg.type === "screen:stop" && msg.computerId) {
        const conn = connections.get(msg.computerId);
        if (conn) send(conn.ws, { type: "command", requestId: uuid(), action: "screen:stop", payload: {} });
      }
      if (msg.type === "ping") send(ws, { type: "pong", ts: Date.now() });
    });
    ws.on("close", () => adminSockets.delete(ws));
  });

  const heartbeat = setInterval(() => {
    for (const ws of agentWss.clients) {
      if (!ws.isAlive) {
        ws.terminate();
        continue;
      }
      ws.isAlive = false;
      try {
        ws.ping();
      } catch {
        // ignore
      }
    }
    for (const ws of adminSockets) {
      if (!ws.isAlive) {
        ws.terminate();
        continue;
      }
      ws.isAlive = false;
      try {
        ws.ping();
      } catch {
        // ignore
      }
    }
  }, 30000);

  function setTelemetryInterval(seconds) {
    const interval = Math.min(60, Math.max(1, Number(seconds) || 2));
    for (const { ws } of connections.values()) {
      send(ws, { type: "welcome", payload: { telemetryIntervalSec: interval } });
    }
  }

  return {
    request,
    broadcast,
    broadcastState,
    setTelemetryInterval,
    getConnection: (id) => connections.get(id),
    hasConnection: (id) => connections.has(id),
    stop() {
      clearInterval(heartbeat);
      for (const { ws } of connections.values()) ws.close(1001, "server stopping");
      for (const ws of adminSockets) ws.close(1001, "server stopping");
      agentWss.close();
      adminWss.close();
    },
  };
}
