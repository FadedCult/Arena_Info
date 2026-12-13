import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createLogStore } from "../log-store.mjs";
import { dateKey } from "../util.mjs";

test("logs are appended, redacted, filtered by day and searchable", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "arena-logs-"));
  const store = createLogStore({ dir });
  store.append({ level: "info", category: "admin", action: "pc_reboot", message: "Перезагрузка", computerId: "PC-01", computerName: "PC-01" });
  store.append({ level: "error", category: "smartshell", action: "auth", message: "Ошибка", meta: { password: "secret", access_token: "abc" } });
  const all = store.list({ date: dateKey() });
  assert.equal(all.total, 2);
  assert.equal(all.items[0].action, "auth");
  assert.equal(all.items[0].meta.password, "[redacted]");
  assert.equal(all.items[0].meta.access_token, "[redacted]");
  const filtered = store.list({ date: dateKey(), category: "admin", search: "PC-01" });
  assert.equal(filtered.total, 1);
  assert.equal(filtered.items[0].action, "pc_reboot");
  assert.deepEqual(store.days(), [dateKey()]);
});
