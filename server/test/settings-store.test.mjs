import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createSettingsStore } from "../settings-store.mjs";

test("settings store generates secrets, merges updates and hides them from public view", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "arena-settings-"));
  const store = createSettingsStore({ dir, demo: false, port: 17001 });
  const initial = store.get();
  assert.equal(initial.smartshell.endpoint, "https://billing.smartshell.gg/api/graphql");
  assert.ok(initial.server.agentKey.length > 10);
  assert.ok(initial.server.adminToken.length > 10);

  const publicSettings = store.public();
  assert.equal(publicSettings.server.agentKey, undefined);
  assert.equal(publicSettings.server.adminToken, undefined);

  store.update({ server: { port: 18001, telemetryIntervalSec: 5 }, smartshell: { enabled: true } });
  assert.equal(store.get().server.port, 18001);
  assert.equal(store.get().server.telemetryIntervalSec, 5);
  assert.equal(store.get().smartshell.enabled, true);

  store.update({ server: { port: 100 } });
  assert.equal(store.get().server.port, 10001);

  store.update({ smartshell: { phone: "79990000000", password: "secret", enabled: true } });
  assert.equal(store.get().smartshell.phone, undefined);
  assert.equal(store.get().smartshell.password, undefined);
  assert.equal(store.public().smartshell.phone, undefined);
  const raw = fs.readFileSync(path.join(dir, "settings.json"), "utf8");
  assert.ok(!raw.includes("79990000000"));
  assert.ok(!raw.includes("secret"));

  store.update({ smartshell: { endpoint: "https://owner.smartshell.gg/api/graphql" } });
  assert.equal(store.get().smartshell.endpoint, "https://billing.smartshell.gg/api/graphql");

  const oldKey = store.get().server.agentKey;
  store.rotateAgentKey();
  assert.notEqual(store.get().server.agentKey, oldKey);
});
