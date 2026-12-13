import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { WebSocket } from "ws";
import { createArenaServer } from "../index.mjs";
import { dateKey } from "../util.mjs";

function waitForMessage(ws, predicate, timeoutMs = 3000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      ws.off("message", onMessage);
      reject(new Error("message timeout"));
    }, timeoutMs);
    function onMessage(raw) {
      const message = JSON.parse(raw.toString());
      if (predicate(message)) {
        clearTimeout(timer);
        ws.off("message", onMessage);
        resolve(message);
      }
    }
    ws.on("message", onMessage);
  });
}

function open(ws) {
  return new Promise((resolve, reject) => {
    ws.once("open", resolve);
    ws.once("error", reject);
  });
}

test("local API, agent WebSocket, logs and installer work end-to-end", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "arena-api-"));
  const arena = createArenaServer({ userDataDir: dir, demo: false, requestedPort: 21000 + Math.floor(Math.random() * 2000) });
  const port = await arena.start();
  const base = `http://127.0.0.1:${port}`;
  t.after(async () => {
    await arena.stop();
  });

  const health = await fetch(`${base}/api/health`).then((r) => r.json());
  assert.equal(health.ok, true);

  const empty = await fetch(`${base}/api/state`).then((r) => r.json());
  assert.equal(empty.summary.total, 0);
  assert.equal(empty.smartshell.enabled, false);
  assert.ok(empty.install.command.includes("/install/agent.ps1"));

  const key = arena.settingsStore.get().server.agentKey;
  const ws = new WebSocket(`ws://127.0.0.1:${port}/agent?key=${key}`);
  await open(ws);
  const welcomePromise = waitForMessage(ws, (m) => m.type === "welcome");
  ws.send(
    JSON.stringify({
      type: "hello",
      payload: {
        agentId: "agent-test-1",
        name: "TEST-PC",
        hostname: "TEST-PC",
        version: "1.0.0",
        platform: "win32",
        os: "Windows 11",
        ip: "192.168.1.50",
      },
    }),
  );
  const welcome = await welcomePromise;
  assert.equal(welcome.payload.name, "TEST-PC");

  ws.send(
    JSON.stringify({
      type: "metrics",
      payload: {
        cpu: { tempC: 42, loadPercent: 17, name: "Test CPU", cores: 8 },
        gpu: { tempC: 55, loadPercent: 66, name: "Test GPU" },
        fans: [{ name: "CPU Fan", rpm: 1000 }],
        disks: [{ mount: "C:", percent: 44 }],
        network: { downMbps: 1.5, upMbps: 2.5, ip: "192.168.1.50" },
        uptimeSec: 100,
      },
    }),
  );

  let state;
  for (let i = 0; i < 20; i += 1) {
    state = await fetch(`${base}/api/state`).then((r) => r.json());
    if (state.computers.length && state.computers[0].cpuTemp === 42) break;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  assert.equal(state.computers.length, 1);
  assert.equal(state.computers[0].name, "TEST-PC");
  assert.equal(state.computers[0].cpuTemp, 42);
  assert.equal(state.computers[0].gpu, 66);
  assert.equal(state.computers[0].hasDiskD, false);
  assert.equal(state.aggregate.down, 1.5);

  const logs = await fetch(`${base}/api/logs?date=${dateKey()}`).then((r) => r.json());
  assert.ok(logs.items.some((item) => item.action === "agent_connected"));

  const renamed = await fetch(`${base}/api/computers/${encodeURIComponent(state.computers[0].id)}`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: "TEST-PC-RENAMED" }),
  }).then((r) => r.json());
  assert.equal(renamed.computer.name, "TEST-PC-RENAMED");

  const installer = await fetch(`${base}/install/agent.ps1`).then((r) => r.text());
  assert.equal(installer.charCodeAt(0), "p".charCodeAt(0));
  assert.ok(installer.includes("ArenaInfoAgentSession"));

  const userscript = await fetch(`${base}/extension/arena-smartshell.user.js`).then((r) => r.text());
  assert.ok(userscript.includes("api/ext/computers"));

  const extState = await fetch(`${base}/api/ext/computers`).then((r) => r.json());
  assert.equal(extState.computers.length, 1);
  assert.equal(extState.computers[0].name, "TEST-PC-RENAMED");
  const extPatched = await fetch(`${base}/api/ext/computers/${encodeURIComponent(state.computers[0].id)}`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ rustDeskId: "123456789", cleanupPaths: ["C:\\Temp\\Steam"] }),
  }).then((r) => r.json());
  assert.equal(extPatched.computer.rustDeskId, "123456789");
  assert.deepEqual(extPatched.computer.cleanupPaths, ["C:\\Temp\\Steam"]);

  const zip = await fetch(`${base}/install/agent.zip`);
  assert.equal(zip.status, 200);
  const zipBytes = Buffer.from(await zip.arrayBuffer());
  assert.equal(zipBytes.subarray(0, 2).toString(), "PK");

  const adminWs = new WebSocket(`ws://127.0.0.1:${port}/ws/admin`);
  const adminStatePromise = waitForMessage(adminWs, (m) => m.type === "state");
  await open(adminWs);
  const adminState = await adminStatePromise;
  assert.equal(adminState.payload.computers[0].name, "TEST-PC-RENAMED");
  adminWs.close();
  ws.close();

  const localCors = await fetch(`${base}/api/health`, { headers: { origin: base } });
  assert.equal(localCors.headers.get("access-control-allow-origin"), base);
  const foreignCors = await fetch(`${base}/api/health`, { headers: { origin: "https://evil.example" } });
  assert.equal(foreignCors.headers.get("access-control-allow-origin"), null);

  const foreignAdmin = new WebSocket(`ws://127.0.0.1:${port}/ws/admin`, { origin: "https://evil.example" });
  await assert.rejects(open(foreignAdmin));
});
