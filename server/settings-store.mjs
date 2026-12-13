import path from "node:path";
import { readJson, uuid, writeJsonAtomic } from "./util.mjs";

export const DEFAULT_SMARTSHELL_ENDPOINT = "https://owner.smartshell.gg/api/graphql";

export function defaultSettings({ demo = false, port = 17001 } = {}) {
  return {
    version: 1,
    server: {
      port,
      host: "0.0.0.0",
      agentKey: uuid(),
      adminToken: uuid(),
      telemetryIntervalSec: 2,
      allowLanAdmin: false,
    },
    smartshell: {
      enabled: false,
      endpoint: DEFAULT_SMARTSHELL_ENDPOINT,
      syncIntervalSec: 120,
      autoConnect: true,
      clubId: null,
    },
    app: {
      demo,
      language: "ru",
      minimizeToTray: false,
      startWithSystem: false,
    },
  };
}

function merge(base, patch) {
  if (Array.isArray(base)) return Array.isArray(patch) ? patch : base;
  if (!base || typeof base !== "object") return patch ?? base;
  const out = { ...base };
  for (const [key, value] of Object.entries(patch || {})) {
    if (key === "__proto__" || key === "constructor" || key === "prototype") continue;
    out[key] = key in base ? merge(base[key], value) : value;
  }
  return out;
}

export function createSettingsStore({ dir, demo = false, port = 17001 }) {
  const file = path.join(dir, "settings.json");
  const defaults = defaultSettings({ demo, port });

  function normalize(value) {
    const next = merge(defaults, value || {});
    next.server = { ...defaults.server, ...(next.server && typeof next.server === "object" ? next.server : {}) };
    next.smartshell = { ...defaults.smartshell, ...(next.smartshell && typeof next.smartshell === "object" ? next.smartshell : {}) };
    next.app = { ...defaults.app, ...(next.app && typeof next.app === "object" ? next.app : {}) };
    if (!next.server.agentKey) next.server.agentKey = defaults.server.agentKey;
    if (!next.server.adminToken) next.server.adminToken = defaults.server.adminToken;
    next.server.port = Math.min(65535, Math.max(10001, Number(next.server.port) || port));
    next.server.telemetryIntervalSec = Math.min(60, Math.max(1, Number(next.server.telemetryIntervalSec) || 2));
    next.smartshell.syncIntervalSec = Math.min(3600, Math.max(60, Number(next.smartshell.syncIntervalSec) || 120));
    return next;
  }

  let settings = normalize(readJson(file, {}));

  function save() {
    writeJsonAtomic(file, settings);
    return settings;
  }

  if (!readJson(file, null)) save();
  if (settings.smartshell && "phone" in settings.smartshell) {
    delete settings.smartshell.phone;
    save();
  }

  return {
    get() {
      return settings;
    },
    update(patch) {
      const safePatch = structuredClone(patch || {});
      delete safePatch.server?.agentKey;
      delete safePatch.server?.adminToken;
      delete safePatch.smartshell?.phone;
      delete safePatch.smartshell?.password;
      settings = normalize(merge(settings, safePatch));
      return save();
    },
    rotateAgentKey() {
      settings.server.agentKey = uuid();
      return save();
    },
    public() {
      return {
        server: {
          port: settings.server.port,
          host: settings.server.host,
          telemetryIntervalSec: settings.server.telemetryIntervalSec,
          allowLanAdmin: settings.server.allowLanAdmin,
        },
        smartshell: {
          enabled: settings.smartshell.enabled,
          endpoint: settings.smartshell.endpoint,
          syncIntervalSec: settings.smartshell.syncIntervalSec,
          autoConnect: settings.smartshell.autoConnect,
          clubId: settings.smartshell.clubId,
        },
        app: settings.app,
      };
    },
    save,
  };
}
