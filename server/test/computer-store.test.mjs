import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createComputerStore, flattenComputer } from "../computer-store.mjs";

test("demo store has 15 computers and matches the design summary", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "arena-pc-"));
  const store = createComputerStore({ dir, demo: true });
  assert.equal(store.summary().total, 15);
  assert.equal(store.summary().online, 3);
  assert.equal(store.summary().offline, 12);
  const first = store.list()[0];
  assert.equal(first.name, "PC-01");
  assert.equal(first.online, true);
  assert.equal(first.cpuTemp, 54);
  assert.equal(first.gpu, 80);
  assert.equal(first.diskC, 93);
  assert.equal(first.hasDiskD, true);
});

test("agent hello, metrics, rename, mapping and aggregate", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "arena-pc2-"));
  const store = createComputerStore({ dir, demo: false });
  const c = store.upsertHello({ agentId: "agent-1", name: "GAME-01", hostname: "GAME-01", version: "1.0", platform: "win32" }, "192.168.1.20");
  assert.equal(c.id, "agent-1");
  assert.equal(c.name, "GAME-01");
  store.updateMetrics(c.id, {
    cpu: { tempC: 50, loadPercent: 12 },
    gpu: { tempC: 60, loadPercent: 70 },
    fans: [{ name: "CPU", rpm: 1100 }],
    disks: [{ mount: "C:", percent: 50 }],
    network: { downMbps: 2, upMbps: 4, ip: "192.168.1.20" },
  });
  const flat = flattenComputer(store.findById(c.id));
  assert.equal(flat.cpuTemp, 50);
  assert.equal(flat.gpu, 70);
  assert.equal(flat.fan, 1100);
  assert.equal(flat.diskD, null);
  assert.equal(flat.hasDiskD, false);
  assert.deepEqual(store.aggregate(), { down: 2, up: 4, online: 1 });

  store.updateMetrics(c.id, {
    network: { down: 1.5, up: 0.25 },
  });
  assert.deepEqual(store.aggregate(), { down: 1.5, up: 0.25, online: 1 });
  assert.equal(flattenComputer(store.findById(c.id)).down, 1.5);

  store.rename(c.id, "GAME-ALPHA");
  assert.equal(store.findById(c.id).name, "GAME-ALPHA");
  store.mapSmartShell(c.id, 123, { id: 123, alias: "alpha" });
  assert.equal(store.findById(c.id).smartShellHostId, 123);
  store.setOnline(c.id, false);
  assert.equal(store.summary().offline, 1);

  const second = store.upsertHello({ agentId: "agent-2", name: "GAME-01", hostname: "GAME-01" }, "192.168.1.21");
  assert.equal(second.id, "agent-2");
  assert.equal(store.summary().total, 2);

  store.upsertHello({ agentId: "agent-13", name: "PC-13", hostname: "PC-13" }, "192.168.1.33");
  store.upsertHello({ agentId: "agent-2n", name: "PC-2", hostname: "PC-2" }, "192.168.1.22");
  assert.deepEqual(
    store.list().map((item) => item.name),
    ["alpha", "GAME-01", "PC-2", "PC-13"],
  );
});
