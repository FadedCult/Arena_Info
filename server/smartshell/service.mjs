import { fork } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { readJson, uuid, writeJsonAtomic } from "../util.mjs";

function resolveWorkerFile() {
  const bundled = fileURLToPath(new URL("./worker.mjs", import.meta.url));
  const unpacked = bundled.replace(`${path.sep}app.asar${path.sep}`, `${path.sep}app.asar.unpacked${path.sep}`);
  return unpacked !== bundled && fs.existsSync(unpacked) ? unpacked : bundled;
}

const WORKER_FILE = resolveWorkerFile();

export function createSmartShellService({ dir, secureStore, settingsStore, logStore, onStatus = null }) {
  const cacheFile = path.join(dir, "smartshell-cache.json");
  let worker = null;
  let readyPromise = null;
  let readyResolve = null;
  let startingPromise = null;
  let restartTimer = null;
  let stopping = false;
  const pending = new Map();
  let workerStatus = {
    enabled: false,
    configured: false,
    authorized: false,
    club: null,
    lastSyncAt: null,
    lastError: null,
    nextSyncAt: null,
    hostCount: 0,
    stale: false,
  };
  let cache = readJson(cacheFile, { updatedAt: null, club: null, hosts: [], error: null }) || {
    updatedAt: null,
    club: null,
    hosts: [],
    error: null,
  };

  function getCredentials() {
    return secureStore.get("smartshell_credentials", null);
  }

  function getTokens() {
    return secureStore.get("smartshell_tokens", null);
  }

  function persistCache(next) {
    cache = next;
    writeJsonAtomic(cacheFile, cache);
  }

  function status() {
    const settings = settingsStore.get().smartshell;
    const creds = getCredentials();
    return {
      enabled: Boolean(settings.enabled),
      configured: Boolean(creds?.phone && creds?.password),
      authorized: Boolean(workerStatus.authorized),
      club: workerStatus.club || cache.club || null,
      hosts: cache.hosts || [],
      hostCount: cache.hosts?.length || 0,
      lastSyncAt: workerStatus.lastSyncAt || cache.updatedAt || null,
      lastError: workerStatus.lastError || cache.error || null,
      nextSyncAt: workerStatus.nextSyncAt || null,
      stale: Boolean(workerStatus.stale || (cache.error && cache.updatedAt)),
      endpoint: settings.endpoint,
      phone: creds?.phone || "",
      clubId: settings.clubId || creds?.clubId || null,
      workerRunning: Boolean(worker?.connected),
      updatedAt: cache.updatedAt,
    };
  }

  function notify() {
    try {
      onStatus?.(status());
    } catch {
      // UI notification must never break the background service.
    }
  }

  function log(level, message, meta = null) {
    logStore.append({ level, category: "smartshell", action: "smartshell", message, meta });
  }

  function resolvePending(id, message) {
    const item = pending.get(id);
    if (!item) return;
    pending.delete(id);
    clearTimeout(item.timer);
    if (message.ok) item.resolve(message.data);
    else item.reject(new Error(message.error || "SmartShell worker error"));
  }

  function request(type, payload = {}, timeoutMs = 45_000) {
    return new Promise((resolve, reject) => {
      if (!worker?.connected) return reject(new Error("Сервис SmartShell не запущен"));
      const id = uuid();
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error("Сервис SmartShell не ответил вовремя"));
      }, timeoutMs);
      pending.set(id, { resolve, reject, timer });
      worker.send({ type, id, payload });
    });
  }

  function attachWorker(child) {
    worker = child;
    readyPromise = new Promise((resolve) => {
      readyResolve = resolve;
    });
    child.on("message", (msg) => {
      if (!msg || typeof msg !== "object") return;
      if (msg.type === "status") {
        workerStatus = { ...workerStatus, ...msg.payload };
        notify();
        return;
      }
      if (msg.type === "cache") {
        persistCache(msg.payload || { updatedAt: null, club: null, hosts: [], error: null });
        notify();
        return;
      }
      if (msg.type === "tokens") {
        secureStore.set("smartshell_tokens", msg.payload);
        return;
      }
      if (msg.type === "log") {
        log(msg.payload?.level || "info", msg.payload?.message || "SmartShell", msg.payload?.meta);
        return;
      }
      if (msg.type === "ready") {
        readyResolve?.();
        return;
      }
      if (msg.type === "result") {
        resolvePending(msg.id, msg);
      }
    });
    child.on("error", (err) => {
      log("error", `SmartShell worker: ${err.message}`);
    });
    child.on("exit", (code, signal) => {
      worker = null;
      readyResolve?.();
      for (const [id, item] of pending) {
        clearTimeout(item.timer);
        item.reject(new Error("Сервис SmartShell остановился"));
        pending.delete(id);
      }
      if (!stopping) {
        log("warn", `SmartShell worker остановился (${signal || code})`);
        workerStatus = { ...workerStatus, authorized: false, lastError: "Сервис SmartShell остановлен" };
        notify();
        if (settingsStore.get().smartshell.enabled) {
          clearTimeout(restartTimer);
          restartTimer = setTimeout(() => ensureWorker().catch(() => {}), 15000);
          restartTimer.unref?.();
        }
      }
    });
    child.stdout?.on("data", (buf) => {
      const text = buf.toString().trim();
      if (text) log("debug", text.slice(0, 500));
    });
    child.stderr?.on("data", (buf) => {
      const text = buf.toString().trim();
      if (text) log("warn", text.slice(0, 1000));
    });
  }

  async function ensureWorker() {
    if (worker?.connected) return worker;
    if (startingPromise) return startingPromise;
    startingPromise = (async () => {
      const settings = settingsStore.get().smartshell;
      const creds = getCredentials();
      const child = fork(WORKER_FILE, [], {
        stdio: ["ignore", "pipe", "pipe", "ipc"],
        env: {
          ...process.env,
          NODE_ENV: process.env.NODE_ENV || "production",
          ...(process.versions.electron ? { ELECTRON_RUN_AS_NODE: "1" } : {}),
        },
      });
      attachWorker(child);
      child.send({
        type: "init",
        payload: {
          config: {
            enabled: Boolean(settings.enabled),
            endpoint: settings.endpoint,
            syncIntervalSec: settings.syncIntervalSec,
            autoConnect: settings.autoConnect,
            clubId: settings.clubId || creds?.clubId || null,
          },
          credentials: creds ? { phone: creds.phone, password: creds.password } : { phone: "", password: "" },
          tokens: getTokens(),
          cache,
        },
      });
      await Promise.race([readyPromise, new Promise((resolve) => setTimeout(resolve, 4000))]);
      return child;
    })().finally(() => {
      startingPromise = null;
    });
    return startingPromise;
  }

  async function stopWorker() {
    const child = worker;
    stopping = true;
    if (child) {
      try {
        if (child.connected) child.send({ type: "shutdown" });
      } catch {
        // ignore
      }
      await new Promise((resolve) => {
        if (child.exitCode !== null) return resolve();
        const timer = setTimeout(() => {
          try {
            child.kill();
          } catch {
            // ignore
          }
          resolve();
        }, 1000);
        child.once("exit", () => {
          clearTimeout(timer);
          resolve();
        });
      });
    }
    worker = null;
    stopping = false;
  }

  return {
    async start() {
      const settings = settingsStore.get().smartshell;
      const creds = getCredentials();
      if (!settings.enabled) {
        notify();
        return;
      }
      if (!creds?.phone || !creds?.password) {
        workerStatus = { ...workerStatus, enabled: true, configured: false, authorized: false, lastError: null };
        notify();
        return;
      }
      try {
        await ensureWorker();
        if (settings.autoConnect) request("sync").catch((err) => log("warn", err.message));
      } catch (err) {
        log("error", `SmartShell не запущен: ${err.message}`);
      }
    },
    async configure({ phone, password, clubId, enabled, endpoint, syncIntervalSec, autoConnect }) {
      const previous = getCredentials() || {};
      const nextCreds = {
        phone: String(phone ?? previous.phone ?? "").trim(),
        password: password ? String(password) : previous.password || "",
        clubId: clubId !== undefined && clubId !== "" && clubId !== null ? Number(clubId) : previous.clubId || null,
      };
      secureStore.set("smartshell_credentials", nextCreds);
      settingsStore.update({
        smartshell: {
          enabled: Boolean(enabled),
          endpoint: endpoint || settingsStore.get().smartshell.endpoint,
          syncIntervalSec: syncIntervalSec || settingsStore.get().smartshell.syncIntervalSec,
          autoConnect: autoConnect !== false,
          clubId: nextCreds.clubId,
        },
      });
      await stopWorker();
      secureStore.delete("smartshell_tokens");
      workerStatus = {
        enabled: Boolean(enabled),
        configured: Boolean(nextCreds.phone && nextCreds.password),
        authorized: false,
        club: null,
        lastSyncAt: null,
        lastError: null,
        nextSyncAt: null,
        hostCount: cache.hosts?.length || 0,
        stale: Boolean(cache.error),
      };
      log("info", enabled ? "Настройки SmartShell сохранены" : "Интеграция SmartShell отключена");
      if (enabled && nextCreds.phone && nextCreds.password) await this.start();
      notify();
      return status();
    },
    async testConnection({ phone, password, clubId }) {
      const creds = getCredentials() || {};
      const testPhone = phone || creds.phone;
      const testPassword = password || creds.password;
      if (!testPhone || !testPassword) throw new Error("Укажите телефон и пароль SmartShell");
      if (!worker?.connected) {
        await ensureWorker();
      }
      const result = await request("test", { phone: testPhone, password: testPassword, clubId: clubId || settingsStore.get().smartshell.clubId });
      return result;
    },
    async syncNow() {
      if (!worker?.connected) await ensureWorker();
      return request("sync");
    },
    async executeOperation(name, args) {
      if (!worker?.connected) await ensureWorker();
      return request("operation", { name, args });
    },
    async disable() {
      settingsStore.update({ smartshell: { enabled: false } });
      await stopWorker();
      secureStore.delete("smartshell_tokens");
      workerStatus = { ...workerStatus, enabled: false, authorized: false, nextSyncAt: null };
      log("info", "Интеграция SmartShell отключена");
      notify();
      return status();
    },
    async clearCache() {
      persistCache({ updatedAt: null, club: null, hosts: [], error: null });
      notify();
    },
    status,
    getCache: () => cache,
    async stop() {
      clearTimeout(restartTimer);
      await stopWorker();
    },
  };
}
