import http from "node:http";
import os from "node:os";
import path from "node:path";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { zipSync } from "fflate";
import { createAgentHub } from "./agent-hub.mjs";
import { createComputerStore } from "./computer-store.mjs";
import { createLogStore } from "./log-store.mjs";
import { createSecureStore } from "./secure-store.mjs";
import { createSettingsStore } from "./settings-store.mjs";
import { createSmartShellService } from "./smartshell/service.mjs";
import { handleExtensionApi } from "./extension-api.mjs";
import {
  dateKey,
  ensureDir,
  isLoopback,
  numberOr,
  parseUrl,
  publicIp,
  readBody,
  readJsonBody,
  sendBuffer,
  sendJson,
  sendText,
  timingSafeEqual,
} from "./util.mjs";

const MODULE_DIR = path.dirname(fileURLToPath(import.meta.url));
const AGENT_SOURCE_DIR =
  [
    process.env.ARENA_AGENT_DIR,
    process.resourcesPath ? path.join(process.resourcesPath, "agent") : null,
    path.resolve(MODULE_DIR, "..", "agent"),
    path.resolve(process.cwd(), "agent"),
  ].find((candidate) => candidate && fs.existsSync(candidate)) || path.resolve(MODULE_DIR, "..", "agent");
const VERSION = "1.0.0";
const EXTENSION_FILE = path.resolve(MODULE_DIR, "..", "extension", "arena-smartshell.user.js");
const SENSOR_EXE_CANDIDATES = [
  process.resourcesPath ? path.join(process.resourcesPath, "ArenaSensors.exe") : null,
  path.resolve(MODULE_DIR, "..", "agent", "dist", "ArenaSensors.exe"),
  path.resolve(MODULE_DIR, "..", "sensors", "ArenaSensors", "dist", "ArenaSensors.exe"),
].filter(Boolean);
const DIST_DIR =
  [
    path.resolve(MODULE_DIR, "..", "dist"),
    process.resourcesPath ? path.join(process.resourcesPath, "app.asar", "dist") : null,
    path.resolve(process.cwd(), "dist"),
  ].find((candidate) => candidate && fs.existsSync(candidate)) || path.resolve(MODULE_DIR, "..", "dist");

function lanAddresses() {
  const out = [];
  for (const [name, items] of Object.entries(os.networkInterfaces())) {
    for (const item of items || []) {
      if (item.family === "IPv4" && !item.internal) out.push({ name, address: item.address });
    }
  }
  const score = ({ name, address }) => {
    let value = /^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/.test(address) ? 10 : 0;
    if (/ethernet|wi-?fi|wlan|^en|^eth/i.test(name)) value += 5;
    if (/virtual|vmware|vbox|docker|vethernet|hyper-v|tailscale|zerotier/i.test(name)) value -= 20;
    if (/^169\.254\./.test(address)) value -= 10;
    return value;
  };
  return out.sort((a, b) => score(b) - score(a));
}

function contentDisposition(name) {
  const safe = String(name || "download").replace(/["\r\n]/g, "_");
  return `attachment; filename="${safe}"; filename*=UTF-8''${encodeURIComponent(safe)}`;
}

function createZipBuffer() {
  const files = {};
  function walk(dir, prefix) {
    for (const name of fs.readdirSync(dir)) {
      if (
        name === "__pycache__" ||
        name === "tests" ||
        name === "dist" ||
        name === ".venv" ||
        name === ".pytest_cache" ||
        name.endsWith(".pyc")
      ) {
        continue;
      }
      const full = path.join(dir, name);
      const stat = fs.statSync(full);
      if (stat.isDirectory()) walk(full, `${prefix}${name}/`);
      else files[`${prefix}${name}`] = new Uint8Array(fs.readFileSync(full));
    }
  }
  walk(AGENT_SOURCE_DIR, "agent/");
  return Buffer.from(zipSync(files, { level: 6 }));
}

export function createArenaServer({ userDataDir, safeStorage = null, demo = false, requestedPort = 17001 } = {}) {
  ensureDir(userDataDir);
  const settingsStore = createSettingsStore({ dir: userDataDir, demo, port: requestedPort });
  const secureStore = createSecureStore({ dir: path.join(userDataDir, "secure"), safeStorage });
  const logStore = createLogStore({ dir: path.join(userDataDir, "logs") });
  const computerStore = createComputerStore({ dir: userDataDir, demo: demo || settingsStore.get().app.demo });
  let actualPort = settingsStore.get().server.port;
  let hub = null;
  let server = null;
  let smartShell = null;
  let tickTimer = null;
  let staleTimer = null;

  function adminAllowed(req) {
    if (isLoopback(req)) return true;
    if (!settingsStore.get().server.allowLanAdmin) return false;
    const header = req.headers["x-admin-token"] || "";
    const url = parseUrl(req);
    return timingSafeEqual(header || url.searchParams.get("token") || "", settingsStore.get().server.adminToken);
  }

  function corsOrigin(req) {
    const origin = req.headers.origin;
    if (!origin) return null;
    if (origin === "null" || origin === "file://" || origin.startsWith("file:///")) return null;
    try {
      const parsed = new URL(origin);
      const host = parsed.hostname;
      if ((host === "127.0.0.1" || host === "localhost") && Number(parsed.port) === Number(actualPort)) return origin;
    } catch {
      return null;
    }
    // Vite's dev proxy keeps the browser origin while forwarding to this API.
    if (settingsStore.get().app.demo) return origin;
    return null;
  }

  function preferredLanAddress() {
    const addresses = lanAddresses();
    const isPrivate = (address) =>
      address.startsWith("10.") ||
      address.startsWith("192.168.") ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(address);
    return addresses.find((item) => isPrivate(item.address))?.address || addresses[0]?.address || "127.0.0.1";
  }

  function serverBaseUrl() {
    return `http://${preferredLanAddress()}:${actualPort}`;
  }

  function installCommand() {
    const base = serverBaseUrl();
    const key = settingsStore.get().server.agentKey;
    return `powershell -NoProfile -ExecutionPolicy Bypass -Command "& ([scriptblock]::Create((iwr '${base}/install/agent.ps1' -UseBasicParsing).Content)) -Server '${base}' -Key '${key}'"`;
  }

  function agentExeAvailable() {
    return fs.existsSync(path.join(AGENT_SOURCE_DIR, "dist", "ArenaAgent.exe"));
  }

  function buildState() {
    const computers = computerStore.list();
    const smartshell = smartShell?.status() || {
      enabled: false,
      configured: false,
      authorized: false,
      club: null,
      hosts: [],
      lastSyncAt: null,
      lastError: null,
      stale: false,
      endpoint: "",
      workerRunning: false,
    };
    return {
      now: new Date().toISOString(),
      version: VERSION,
      app: { demo: Boolean(settingsStore.get().app.demo), language: "ru" },
      server: {
        port: actualPort,
        configuredPort: settingsStore.get().server.port,
        host: settingsStore.get().server.host,
        addresses: lanAddresses(),
        baseUrl: serverBaseUrl(),
        lanAdminEnabled: settingsStore.get().server.allowLanAdmin,
      },
      summary: computerStore.summary(),
      aggregate: computerStore.aggregate(),
      computers,
      smartshell: { ...smartshell, hosts: undefined },
      install: {
        command: installCommand(),
        baseUrl: serverBaseUrl(),
      },
    };
  }

  function normalizeMatchValue(value) {
    return String(value || "").trim().toLowerCase().replace(/\.local$/, "");
  }

  function normalizeMac(value) {
    return String(value || "").toLowerCase().replace(/[^0-9a-f]/g, "");
  }

  function autoMapSmartShellHosts() {
    if (!smartShell) return;
    const hosts = smartShell.getCache().hosts || [];
    if (!hosts.length) return;
    for (const computer of computerStore.list()) {
      if (computer.smartShellHostId) continue;
      const localName = normalizeMatchValue(computer.hostname || computer.name);
      const localMac = normalizeMac(computer.mac);
      const matches = hosts.filter((host) => {
        if (computer.ip && host.ip && computer.ip === host.ip) return true;
        if (localMac && host.mac && localMac === normalizeMac(host.mac)) return true;
        const hostNames = [host.alias, host.dnsName].map(normalizeMatchValue).filter(Boolean);
        return Boolean(localName && hostNames.includes(localName));
      });
      if (matches.length === 1) {
        computerStore.mapSmartShell(computer.id, matches[0].id, matches[0]);
        logStore.append({
          level: "info",
          category: "smartshell",
          action: "smartshell_auto_map",
          message: `Компьютер ${computer.name} автоматически сопоставлен с хостом SmartShell #${matches[0].id}`,
          computerId: computer.id,
          computerName: computer.name,
          meta: { hostId: matches[0].id, alias: matches[0].alias, ip: matches[0].ip || null },
        });
      }
    }
  }

  function broadcastState() {
    try {
      hub?.broadcast({ type: "state", payload: buildState() });
    } catch {
      // ignore transient WS errors
    }
  }

  function adminLog(req, { level = "info", category = "admin", action, message, computer = null, meta = null }) {
    return logStore.append({
      level,
      category,
      action,
      message,
      computerId: computer?.id || null,
      computerName: computer?.name || null,
      meta: { ip: publicIp(req), ...(meta || {}) },
    });
  }

  function findComputerOr404(res, id) {
    const computer = computerStore.findById(id);
    if (!computer) {
      sendJson(res, 404, { error: "Компьютер не найден" });
      return null;
    }
    return computer;
  }

  function handleSmartshell(req, res, url, segments) {
    const action = segments[2] || "status";
    if (action === "status" && req.method === "GET") {
      return sendJson(res, 200, { status: smartShell.status(), cache: smartShell.getCache() });
    }
    if (action === "config" && req.method === "POST") {
      return (async () => {
        const body = await readJsonBody(req);
        const status = await smartShell.configure({
          phone: body.phone,
          password: body.password,
          clubId: body.clubId,
          enabled: Boolean(body.enabled),
          endpoint: body.endpoint,
          syncIntervalSec: numberOr(body.syncIntervalSec, settingsStore.get().smartshell.syncIntervalSec),
          autoConnect: body.autoConnect !== false,
        });
        adminLog(req, {
          action: "smartshell_config",
          message: "Сохранены настройки SmartShell",
          meta: { enabled: Boolean(body.enabled), clubId: body.clubId || null },
        });
        broadcastState();
        sendJson(res, 200, { ok: true, status });
      })().catch((err) => sendJson(res, 400, { error: err.message }));
    }
    if (action === "test" && req.method === "POST") {
      return (async () => {
        const body = await readJsonBody(req);
        const result = await smartShell.testConnection(body);
        adminLog(req, {
          level: result.ok ? "info" : "warn",
          action: "smartshell_test",
          message: result.ok ? "Проверка SmartShell успешна" : "Проверка SmartShell не удалась",
          meta: { hosts: result.hostsCount },
        });
        sendJson(res, 200, { ok: true, ...result });
      })().catch((err) => sendJson(res, 400, { ok: false, error: err.message }));
    }
    if (action === "disable" && req.method === "POST") {
      return (async () => {
        const status = await smartShell.disable();
        adminLog(req, { action: "smartshell_disable", message: "Интеграция SmartShell отключена" });
        broadcastState();
        sendJson(res, 200, { ok: true, status });
      })().catch((err) => sendJson(res, 500, { error: err.message }));
    }
    if (action === "sync" && req.method === "POST") {
      return (async () => {
        const status = await smartShell.syncNow();
        adminLog(req, { action: "smartshell_sync", message: "Ручная синхронизация SmartShell" });
        broadcastState();
        sendJson(res, 200, { ok: true, status: smartShell.status(), cache: smartShell.getCache() });
      })().catch((err) => sendJson(res, 502, { ok: false, error: err.message, status: smartShell.status() }));
    }
    if (action === "hosts" && req.method === "GET") {
      const cache = smartShell.getCache();
      return sendJson(res, 200, {
        hosts: cache.hosts || [],
        updatedAt: cache.updatedAt,
        stale: Boolean(cache.error && cache.updatedAt),
        error: cache.error,
        club: cache.club,
        status: smartShell.status(),
      });
    }
    if (action === "operation" && req.method === "POST") {
      return (async () => {
        const body = await readJsonBody(req);
        const data = await smartShell.executeOperation(body.name, body.args || {});
        adminLog(req, { action: "smartshell_operation", message: `SmartShell операция ${body.name}`, meta: { args: body.args } });
        sendJson(res, 200, { ok: true, data });
      })().catch((err) => sendJson(res, 400, { ok: false, error: err.message }));
    }
    if (action === "cache" && req.method === "DELETE") {
      return (async () => {
        await smartShell.clearCache();
        adminLog(req, { action: "smartshell_cache_clear", message: "Кэш SmartShell очищен" });
        sendJson(res, 200, { ok: true });
      })().catch((err) => sendJson(res, 500, { error: err.message }));
    }
    return sendJson(res, 404, { error: "Неизвестный метод SmartShell" });
  }

  async function handleApi(req, res, url) {
    const segments = url.pathname.split("/").filter(Boolean);
    if (segments[1] === "health") return sendJson(res, 200, { ok: true, version: VERSION, demo: Boolean(settingsStore.get().app.demo) });
    if (segments[1] === "ext") {
      return handleExtensionApi(req, res, url, { settingsStore, computerStore, hub, logStore, smartShell });
    }
    if (!adminAllowed(req)) return sendJson(res, 403, { error: "Доступ к админскому API запрещён" });

    if (segments[1] === "state" && req.method === "GET") {
      return sendJson(res, 200, buildState());
    }
    if (segments[1] === "settings") {
      if (req.method === "GET") {
        return sendJson(res, 200, {
          ...settingsStore.public(),
          server: { ...settingsStore.public().server, agentKey: settingsStore.get().server.agentKey },
          install: { command: installCommand(), baseUrl: serverBaseUrl(), exeAvailable: agentExeAvailable() },
        });
      }
      if (req.method === "PUT") {
        const body = await readJsonBody(req);
        const updated = settingsStore.update(body);
        if (body.server?.telemetryIntervalSec !== undefined) hub?.setTelemetryInterval(updated.server.telemetryIntervalSec);
        adminLog(req, { action: "settings_update", message: "Изменены настройки приложения", meta: { keys: Object.keys(body) } });
        broadcastState();
        return sendJson(res, 200, { ok: true, settings: { ...settingsStore.public(), server: { ...settingsStore.public().server, agentKey: updated.server.agentKey } } });
      }
    }
    if (segments[1] === "settings" && segments[2] === "rotate-agent-key" && req.method === "POST") {
      settingsStore.rotateAgentKey();
      adminLog(req, { level: "warn", action: "agent_key_rotate", message: "Сгенерирован новый ключ агентов" });
      broadcastState();
      return sendJson(res, 200, { ok: true, agentKey: settingsStore.get().server.agentKey, install: { command: installCommand() } });
    }
    if (segments[1] === "install" && segments[2] === "command" && req.method === "GET") {
      return sendJson(res, 200, {
        command: installCommand(),
        baseUrl: serverBaseUrl(),
        agentKey: settingsStore.get().server.agentKey,
        exeAvailable: agentExeAvailable(),
      });
    }
    if (segments[1] === "computers") {
      if (!segments[2] && req.method === "GET") return sendJson(res, 200, { computers: computerStore.list(), summary: computerStore.summary() });
      const computer = findComputerOr404(res, segments[2]);
      if (!computer) return;
      if (!segments[3] && req.method === "PATCH") {
        const body = await readJsonBody(req);
        if (body.name !== undefined) computerStore.rename(computer.id, body.name);
        if (body.smartShellHostId !== undefined) {
          const hostId = body.smartShellHostId ? Number(body.smartShellHostId) : null;
          const host = (smartShell.getCache().hosts || []).find((h) => Number(h.id) === Number(hostId)) || null;
          computerStore.mapSmartShell(computer.id, hostId, host);
          adminLog(req, {
            action: "smartshell_map",
            message: hostId ? `Компьютер сопоставлен с хостом SmartShell #${hostId}` : "Сопоставление с SmartShell снято",
            computer,
            meta: { smartShellHostId: hostId },
          });
        }
        broadcastState();
        return sendJson(res, 200, { ok: true, computer: computerStore.list().find((c) => c.id === computer.id) });
      }
      if (segments[3] === "command" && req.method === "POST") {
        const body = await readJsonBody(req);
        const action = String(body.action || "");
        const allowed = new Set(["reboot", "shutdown"]);
        if (!allowed.has(action)) return sendJson(res, 400, { error: "Недопустимая команда" });
        try {
          const result = await hub.request(computer.id, `power:${action}`, body.payload || {}, 15000);
          adminLog(req, {
            level: "warn",
            action: `pc_${action}`,
            message: action === "reboot" ? "Отправлена команда перезагрузки" : "Отправлена команда выключения",
            computer,
          });
          sendJson(res, 200, { ok: true, result });
        } catch (err) {
          adminLog(req, { level: "error", action: `pc_${action}`, message: err.message, computer });
          sendJson(res, 502, { ok: false, error: err.message });
        }
        return;
      }
      if (segments[3] === "remote" && segments[4] === "start" && req.method === "POST") {
        const body = await readJsonBody(req);
        try {
          const result = await hub.request(computer.id, "screen:start", body || {}, 15000);
          adminLog(req, { action: "remote_start", message: "Запущено удалённое управление", computer });
          return sendJson(res, 200, { ok: true, result });
        } catch (err) {
          adminLog(req, { level: "error", action: "remote_start", message: err.message, computer });
          return sendJson(res, 502, { ok: false, error: err.message });
        }
      }
      if (segments[3] === "remote" && segments[4] === "stop" && req.method === "POST") {
        try {
          await hub.request(computer.id, "screen:stop", {}, 5000);
        } catch {
          // Agent may already be disconnected.
        }
        adminLog(req, { action: "remote_stop", message: "Остановлено удалённое управление", computer });
        return sendJson(res, 200, { ok: true });
      }
      if (segments[3] === "files" && req.method === "GET" && segments[4] === "download") {
        try {
          const filePath = url.searchParams.get("path") || "";
          const result = await hub.request(computer.id, "files:download", { path: filePath }, 60000);
          const buf = Buffer.from(result.data || "", "base64");
          adminLog(req, { action: "file_download", message: `Скачан файл ${filePath}`, computer, meta: { path: filePath, size: buf.length } });
          return sendBuffer(res, 200, buf, "application/octet-stream", {
            "content-disposition": contentDisposition(result.name || path.basename(filePath)),
            "content-length": String(buf.length),
          });
        } catch (err) {
          adminLog(req, { level: "error", action: "file_download", message: err.message, computer });
          return sendJson(res, 502, { error: err.message });
        }
      }
      if (segments[3] === "files" && req.method === "POST" && segments[4] === "list") {
        return (async () => {
          const body = await readJsonBody(req);
          const result = await hub.request(computer.id, "files:list", { path: body.path || "" }, 15000);
          sendJson(res, 200, result);
        })().catch((err) => sendJson(res, 502, { error: err.message }));
      }
      if (segments[3] === "files" && req.method === "POST" && segments[4] === "open") {
        return (async () => {
          const body = await readJsonBody(req);
          const result = await hub.request(computer.id, "files:open", { path: body.path || "" }, 15000);
          adminLog(req, { action: "file_open", message: `Открыт проводник: ${body.path || ""}`, computer });
          sendJson(res, 200, { ok: true, result });
        })().catch((err) => sendJson(res, 502, { error: err.message }));
      }
      if (segments[3] === "files" && req.method === "POST" && segments[4] === "upload") {
        return (async () => {
          const target = decodeURIComponent(req.headers["x-file-path"] || "");
          if (!target) return sendJson(res, 400, { error: "Не указан путь назначения" });
          const buf = await readBody(req, 64 * 1024 * 1024);
          const result = await hub.request(computer.id, "files:upload", { path: target, data: buf.toString("base64") }, 120000);
          adminLog(req, { action: "file_upload", message: `Загружен файл ${target}`, computer, meta: { path: target, size: buf.length } });
          sendJson(res, 200, { ok: true, result });
        })().catch((err) => sendJson(res, 502, { error: err.message }));
      }
      if (segments[3] === "files" && req.method === "DELETE") {
        return (async () => {
          const target = url.searchParams.get("path") || "";
          const result = await hub.request(computer.id, "files:delete", { path: target }, 30000);
          adminLog(req, { level: "warn", action: "file_delete", message: `Удалён объект ${target}`, computer, meta: { path: target } });
          sendJson(res, 200, { ok: true, result });
        })().catch((err) => sendJson(res, 502, { error: err.message }));
      }
      return sendJson(res, 404, { error: "Неизвестный метод компьютера" });
    }
    if (segments[1] === "logs") {
      if (segments[2] === "days" && req.method === "GET") return sendJson(res, 200, { days: logStore.days(), today: dateKey() });
      if (req.method === "GET") {
        const result = logStore.list({
          date: url.searchParams.get("date") || dateKey(),
          level: url.searchParams.get("level") || "",
          category: url.searchParams.get("category") || "",
          computerId: url.searchParams.get("computerId") || "",
          search: url.searchParams.get("search") || "",
          limit: numberOr(url.searchParams.get("limit"), 200),
          offset: numberOr(url.searchParams.get("offset"), 0),
        });
        return sendJson(res, 200, result);
      }
    }
    if (segments[1] === "smartshell") return handleSmartshell(req, res, url, segments);
    return sendJson(res, 404, { error: "Не найдено" });
  }

  function serveInstaller(req, res, url) {
    if (url.pathname === "/install/agent.ps1") {
      const file = path.join(AGENT_SOURCE_DIR, "installer", "install-agent.ps1");
      try {
        // A BOM is needed when PowerShell runs the file with -File, but it breaks
        // [scriptblock]::Create() in the one-line installer command.
        const script = fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "");
        return sendText(res, 200, script, "text/plain; charset=utf-8");
      } catch {
        return sendText(res, 404, "installer not found");
      }
    }
    if (url.pathname === "/install/agent.zip") {
      try {
        const buf = createZipBuffer();
        return sendBuffer(res, 200, buf, "application/zip", {
          "content-disposition": contentDisposition("arena-agent.zip"),
          "content-length": String(buf.length),
        });
      } catch (err) {
        return sendText(res, 500, `zip failed: ${err.message}`);
      }
    }
    if (url.pathname === "/install/sensors.exe") {
      const sensorExe = SENSOR_EXE_CANDIDATES.find((candidate) => fs.existsSync(candidate));
      if (!sensorExe) return sendText(res, 404, "sensors exe not found");
      return sendBuffer(res, 200, fs.readFileSync(sensorExe), "application/octet-stream", {
        "content-disposition": 'attachment; filename="ArenaSensors.exe"',
      });
    }
    if (url.pathname === "/install/pawnio.exe") {
      const file = path.join(AGENT_SOURCE_DIR, "installer", "PawnIO_setup.exe");
      if (!fs.existsSync(file)) return sendText(res, 404, "PawnIO installer not found");
      return sendBuffer(res, 200, fs.readFileSync(file), "application/octet-stream", {
        "content-disposition": 'attachment; filename="PawnIO_setup.exe"',
      });
    }
    if (url.pathname === "/install/agent.exe") {
      const exe = path.join(AGENT_SOURCE_DIR, "dist", "ArenaAgent.exe");
      try {
        const buf = fs.readFileSync(exe);
        return sendBuffer(res, 200, buf, "application/vnd.microsoft.portable-executable", {
          "content-disposition": contentDisposition("ArenaAgent.exe"),
          "content-length": String(buf.length),
        });
      } catch {
        return sendText(res, 404, "ArenaAgent.exe is not built yet. Run agent/build.ps1 on Windows.");
      }
    }
    if (url.pathname === "/install/version") return sendJson(res, 200, { version: VERSION });
    if (url.pathname === "/extension/arena-smartshell.user.js") {
      try {
        return sendText(res, 200, fs.readFileSync(EXTENSION_FILE, "utf8"), "text/javascript; charset=utf-8");
      } catch {
        return sendText(res, 404, "extension not found");
      }
    }
    return sendText(res, 404, "not found");
  }

  function serveStatic(req, res, url) {
    if (req.method !== "GET" && req.method !== "HEAD") return false;
    let relative;
    try {
      relative = decodeURIComponent(url.pathname);
    } catch {
      return false;
    }
    if (relative === "/" || relative === "") relative = "/index.html";
    const file = path.resolve(DIST_DIR, `.${relative}`);
    if (!file.startsWith(DIST_DIR + path.sep)) return false;
    let stat;
    try {
      stat = fs.statSync(file);
    } catch {
      return false;
    }
    if (!stat.isFile()) return false;
    const types = {
      ".html": "text/html; charset=utf-8",
      ".js": "text/javascript; charset=utf-8",
      ".css": "text/css; charset=utf-8",
      ".json": "application/json; charset=utf-8",
      ".png": "image/png",
      ".jpg": "image/jpeg",
      ".jpeg": "image/jpeg",
      ".svg": "image/svg+xml",
      ".ico": "image/x-icon",
      ".woff": "font/woff",
      ".woff2": "font/woff2",
      ".txt": "text/plain; charset=utf-8",
    };
    const body = fs.readFileSync(file);
    sendBuffer(res, 200, req.method === "HEAD" ? Buffer.alloc(0) : body, types[path.extname(file).toLowerCase()] || "application/octet-stream", {
      "content-length": String(body.length),
    });
    return true;
  }

  server = http.createServer(async (req, res) => {
    const url = parseUrl(req);
    const allowedOrigin = corsOrigin(req);
    if (allowedOrigin) {
      res.setHeader("access-control-allow-origin", allowedOrigin);
      res.setHeader("vary", "Origin");
    }
    res.setHeader("access-control-allow-headers", "content-type,x-admin-token,x-file-path,authorization");
    res.setHeader("access-control-allow-methods", "GET,POST,PUT,PATCH,DELETE,OPTIONS");
    if (req.method === "OPTIONS") {
      res.writeHead(204);
      res.end();
      return;
    }
    try {
      if (url.pathname.startsWith("/api/")) return await handleApi(req, res, url);
      if (url.pathname === "/extension/arena-smartshell.user.js") {
        try {
          return sendText(res, 200, fs.readFileSync(EXTENSION_FILE, "utf8"), "text/javascript; charset=utf-8");
        } catch {
          return sendText(res, 404, "extension not found");
        }
      }
      if (url.pathname.startsWith("/install/")) return serveInstaller(req, res, url);
      if (serveStatic(req, res, url)) return;
      return sendJson(res, 404, { error: "Not found" });
    } catch (err) {
      logStore.append({
        level: "error",
        category: "api",
        action: "request_error",
        message: `${req.method} ${url.pathname}: ${err.message}`,
        meta: { stack: String(err.stack || "").slice(0, 2000) },
      });
      if (!res.headersSent) sendJson(res, err.statusCode || 500, { error: err.message || "Внутренняя ошибка" });
      else res.end();
    }
  });

  hub = createAgentHub({
    server,
    computerStore,
    settingsStore,
    logStore,
    buildState,
    onStateChange: () => {
      autoMapSmartShellHosts();
      broadcastState();
    },
  });

  smartShell = createSmartShellService({
    dir: userDataDir,
    secureStore,
    settingsStore,
    logStore,
    onStatus: () => {
      autoMapSmartShellHosts();
      broadcastState();
    },
  });

  function startTicking() {
    tickTimer = setInterval(() => {
      const changed = computerStore.tickDemo();
      if (changed) broadcastState();
    }, 2000);
    tickTimer.unref?.();
    staleTimer = setInterval(() => {
      computerStore.markStale();
      broadcastState();
    }, 5000);
    staleTimer.unref?.();
  }

  async function listen(port, attempt = 0) {
    return new Promise((resolve, reject) => {
      const onError = (err) => {
        server.off("listening", onListening);
        if (err.code === "EADDRINUSE" && attempt < 20 && port < 65535) {
          listen(port + 1, attempt + 1).then(resolve, reject);
          return;
        }
        reject(err);
      };
      const onListening = () => {
        server.off("error", onError);
        actualPort = server.address().port;
        resolve(actualPort);
      };
      server.once("error", onError);
      server.once("listening", onListening);
      server.listen(port, settingsStore.get().server.host);
    });
  }

  return {
    settingsStore,
    computerStore,
    logStore,
    secureStore,
    smartShell,
    get port() {
      return actualPort;
    },
    get baseUrl() {
      return serverBaseUrl();
    },
    buildState,
    async start() {
      const port = await listen(settingsStore.get().server.port);
      startTicking();
      logStore.append({
        level: "info",
        category: "system",
        action: "server_started",
        message: `Сервер Arena Info запущен на порту ${port}`,
        meta: { demo: Boolean(settingsStore.get().app.demo), baseUrl: serverBaseUrl() },
      });
      smartShell.start().catch((err) => logStore.append({ level: "warn", category: "smartshell", action: "start", message: err.message }));
      return port;
    },
    async stop() {
      clearInterval(tickTimer);
      clearInterval(staleTimer);
      await smartShell?.stop();
      hub?.stop();
      if (server?.listening) {
        await new Promise((resolve) => {
          server.close(resolve);
          server.closeAllConnections?.();
        });
      }
    },
  };
}
