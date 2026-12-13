import fs from "node:fs";
import path from "node:path";
import { dateKey, ensureDir, isDateKey, safeJsonParse, uuid } from "./util.mjs";

const SECRET_KEYS = /^(password|passwd|token|access_token|refresh_token|authorization|agentKey|adminToken|apiKey|secret|phone)$/i;

function redact(value, depth = 0) {
  if (depth > 6 || value == null) return value;
  if (Array.isArray(value)) return value.map((v) => redact(v, depth + 1));
  if (typeof value !== "object") return value;
  const out = {};
  for (const [key, item] of Object.entries(value)) {
    out[key] = SECRET_KEYS.test(key) ? "[redacted]" : redact(item, depth + 1);
  }
  return out;
}

export function createLogStore({ dir, onEntry = null }) {
  ensureDir(dir);

  function fileFor(date) {
    return path.join(dir, `${date}.jsonl`);
  }

  function append({ level = "info", category = "system", action, message, computerId = null, computerName = null, meta = null }) {
    const entry = {
      id: uuid(),
      ts: new Date().toISOString(),
      level,
      category,
      action,
      message: String(message || ""),
      computerId,
      computerName,
      meta: meta ? redact(meta) : null,
    };
    fs.appendFileSync(fileFor(dateKey()), `${JSON.stringify(entry)}\n`, { encoding: "utf8", mode: 0o600 });
    onEntry?.(entry);
    return entry;
  }

  function days() {
    return fs
      .readdirSync(dir)
      .filter((name) => name.endsWith(".jsonl"))
      .map((name) => name.replace(/\.jsonl$/, ""))
      .filter(isDateKey)
      .sort()
      .reverse();
  }

  function list({ date = dateKey(), level = "", category = "", computerId = "", search = "", limit = 200, offset = 0 } = {}) {
    const day = isDateKey(date) ? date : dateKey();
    let lines = [];
    try {
      lines = fs.readFileSync(fileFor(day), "utf8").split("\n").filter(Boolean);
    } catch {
      return { date: day, total: 0, items: [] };
    }
    let items = [];
    for (const line of lines) {
      const entry = safeJsonParse(line);
      if (entry) items.push(entry);
    }
    if (level) items = items.filter((e) => e.level === level);
    if (category) items = items.filter((e) => e.category === category);
    if (computerId) items = items.filter((e) => e.computerId === computerId);
    if (search) {
      const q = String(search).toLowerCase();
      items = items.filter((e) =>
        [e.action, e.message, e.computerName, e.category].filter(Boolean).some((v) => String(v).toLowerCase().includes(q)),
      );
    }
    items.reverse();
    return {
      date: day,
      total: items.length,
      items: items.slice(Math.max(0, offset), Math.max(0, offset) + Math.max(1, Math.min(1000, limit))),
    };
  }

  return { append, list, days, fileFor };
}
