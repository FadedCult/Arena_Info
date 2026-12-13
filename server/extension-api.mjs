import { spawn } from "node:child_process";
import dgram from "node:dgram";
import fs from "node:fs";
import os from "node:os";
import { isLoopback, readJsonBody, sendJson, timingSafeEqual } from "./util.mjs";

function macBytes(value) {
  const hex = String(value || "").replace(/[^0-9a-f]/gi, "");
  if (hex.length !== 12) return null;
  return Buffer.from(hex, "hex");
}

function broadcastAddresses() {
  const result = new Set(["255.255.255.255"]);
  for (const entries of Object.values(os.networkInterfaces())) {
    for (const item of entries || []) {
      if (item.family !== "IPv4" || item.internal) continue;
      const ip = item.address.split(".").map(Number);
      const mask = String(item.netmask || "255.255.255.0").split(".").map(Number);
      if (ip.length !== 4 || mask.length !== 4) continue;
      result.add(ip.map((part, index) => (part & mask[index]) | (~mask[index] & 255)).join("."));
    }
  }
  return [...result];
}

async function sendWake(mac) {
  const bytes = macBytes(mac);
  if (!bytes) throw new Error("У компьютера не сохранён корректный MAC-адрес");
  const packet = Buffer.alloc(6 + 16 * 6, 0xff);
  for (let i = 0; i < 16; i += 1) bytes.copy(packet, 6 + i * 6);
  const targets = broadcastAddresses();
  const socket = dgram.createSocket("udp4");
  await new Promise((resolve, reject) => socket.bind(() => resolve(), reject));
  socket.setBroadcast(true);
  try {
    for (const address of targets) {
      for (const port of [9, 7]) {
        await new Promise((resolve) => {
          socket.send(packet, port, address, () => resolve());
        });
      }
    }
  } finally {
    socket.close();
  }
  return targets;
}

function splitArgs(value) {
  const out = [];
  const pattern = /"([^"]*)"|'([^']*)'|(\S+)/g;
  let match;
  while ((match = pattern.exec(value || ""))) out.push(match[1] ?? match[2] ?? match[3]);
  return out;
}

function launchRustDesk(computer, settings) {
  const id = String(computer.rustDeskId || "").trim();
  if (!id) throw new Error("Для этого компьютера не задан RustDesk ID");
  const config = settings.rustdesk || {};
  const exe = String(config.path || "").trim();
  if (!exe || !fs.existsSync(exe)) throw new Error(`RustDesk не найден: ${exe || "путь не задан"}`);
  const args = splitArgs(String(config.args || "--connect {id}").replaceAll("{id}", id));
  const child = spawn(exe, args, { detached: true, stdio: "ignore", windowsHide: false });
  child.once("error", () => {});
  child.unref();
  return { id, exe, args };
}

function publicComputer(computer) {
  return computer;
}

export async function handleExtensionApi(req, res, url, ctx) {
  const segments = url.pathname.split("/").filter(Boolean);
  if (segments[1] !== "ext") return false;
  const { settingsStore, computerStore, hub, logStore, smartShell } = ctx;
  const settings = settingsStore.get();

  if (!isLoopback(req)) {
    const provided = req.headers["x-arena-token"] || url.searchParams.get("token") || "";
    if (!timingSafeEqual(provided, settings.server.extensionToken)) {
      sendJson(res, 403, { error: "Неверный токен расширения" });
      return true;
    }
  }

  const origin = req.headers.origin;
  if (origin && /^https:\/\/([a-z0-9-]+\.)*smartshell\.gg$/i.test(origin)) {
    res.setHeader("access-control-allow-origin", origin);
    res.setHeader("vary", "Origin");
  }

  const action = segments[2] || "";
  if (action === "ping" && req.method === "GET") {
    sendJson(res, 200, { ok: true, version: "1.0.0" });
    return true;
  }

  if (action === "hosts" && req.method === "GET") {
    const cache = smartShell?.getCache?.() || {};
    sendJson(res, 200, { hosts: cache.hosts || [], updatedAt: cache.updatedAt || null });
    return true;
  }

  if (action === "computers" && !segments[3] && req.method === "GET") {
    sendJson(res, 200, {
      computers: computerStore.list().map(publicComputer),
      hosts: smartShell?.getCache?.().hosts || [],
    });
    return true;
  }

  if (action !== "computers" || !segments[3]) {
    sendJson(res, 404, { error: "Неизвестный метод расширения" });
    return true;
  }

  const computer = computerStore.findById(decodeURIComponent(segments[3]));
  if (!computer) {
    sendJson(res, 404, { error: "Компьютер не найден" });
    return true;
  }
  const sub = segments[4] || "";

  if (!sub && req.method === "PATCH") {
    const body = await readJsonBody(req);
    computerStore.update(computer.id, {
      rustDeskId: body.rustDeskId,
      cleanupPaths: body.cleanupPaths,
    });
    const updated = computerStore.list().find((item) => item.id === computer.id);
    sendJson(res, 200, { ok: true, computer: updated });
    return true;
  }

  if (sub === "action" && req.method === "POST") {
    const body = await readJsonBody(req);
    const actionName = String(body.action || "");
    try {
      if (actionName === "wake") {
        if (computer.online) {
          sendJson(res, 200, { ok: true, result: { alreadyOnline: true } });
          return true;
        }
        const targets = await sendWake(computer.mac);
        logStore.append({
          level: "info",
          category: "admin",
          action: "pc_wake",
          message: `Отправлен Wake-on-LAN для ${computer.name}`,
          computerId: computer.id,
          computerName: computer.name,
          meta: { mac: computer.mac, targets },
        });
        sendJson(res, 200, { ok: true, result: { targets } });
        return true;
      }
      if (actionName === "reboot" || actionName === "shutdown") {
        if (!computer.online) throw new Error("Компьютер офлайн");
        const result = await hub.request(computer.id, `power:${actionName}`, {}, 15000);
        logStore.append({
          level: "warn",
          category: "admin",
          action: `pc_${actionName}`,
          message: actionName === "reboot" ? "Отправлена команда перезагрузки" : "Отправлена команда выключения",
          computerId: computer.id,
          computerName: computer.name,
        });
        sendJson(res, 200, { ok: true, result });
        return true;
      }
      sendJson(res, 400, { error: "Неизвестное действие" });
    } catch (err) {
      sendJson(res, 502, { error: err.message });
    }
    return true;
  }

  if (sub === "cleanup" && req.method === "POST") {
    const body = await readJsonBody(req);
    const paths = Array.isArray(body.paths) && body.paths.length ? body.paths : computer.cleanupPaths || [];
    if (!paths.length) {
      sendJson(res, 400, { error: "Для компьютера не заданы папки очистки" });
      return true;
    }
    try {
      const result = await hub.request(computer.id, "cleanup:run", { paths }, 120000);
      logStore.append({
        level: "info",
        category: "admin",
        action: "disk_cleanup",
        message: `Очистка диска на ${computer.name}`,
        computerId: computer.id,
        computerName: computer.name,
        meta: { paths, freedBytes: result?.freedBytes || 0 },
      });
      sendJson(res, 200, { ok: true, result });
    } catch (err) {
      sendJson(res, 502, { error: err.message });
    }
    return true;
  }

  if (sub === "rustdesk" && req.method === "POST") {
    try {
      const launched = launchRustDesk(computer, settings);
      logStore.append({
        level: "info",
        category: "admin",
        action: "rustdesk_launch",
        message: `Запущено RustDesk для ${computer.name}`,
        computerId: computer.id,
        computerName: computer.name,
        meta: { rustDeskId: launched.id },
      });
      sendJson(res, 200, { ok: true, ...launched });
    } catch (err) {
      sendJson(res, 400, { error: err.message });
    }
    return true;
  }

  sendJson(res, 404, { error: "Неизвестный метод расширения" });
  return true;
}
