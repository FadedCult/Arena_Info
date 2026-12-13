import path from "node:path";
import { nowIso, readJson, round, writeJsonAtomic } from "./util.mjs";

const DISK_VALUES = [
  [93, 67],
  [72, 30],
  [81, 45],
  [64, 22],
  [88, 54],
  [41, 18],
  [76, 36],
  [57, 12],
  [95, 71],
  [33, 9],
  [69, 27],
  [84, 48],
  [52, 21],
  [61, 31],
  [79, 39],
];

function makeDemoMetrics(index) {
  const online = index < 3;
  const [diskC, diskD] = DISK_VALUES[index % DISK_VALUES.length];
  const seed = index + 1;
  return {
    cpu: {
      name: `Intel Core i${index % 2 ? 5 : 7}-12${index % 5}00`,
      tempC: online ? 54 : 0,
      loadPercent: online ? [13, 22, 7][index] : 0,
      powerW: online ? [62, 78, 48][index] : 0,
      cores: 12,
    },
    gpu: {
      name: index % 2 ? "NVIDIA RTX 3060" : "NVIDIA RTX 4060",
      tempC: online ? [65, 71, 65][index] : 0,
      loadPercent: online ? [80, 89, 14][index] : 0,
      powerW: online ? [145, 178, 72][index] : 0,
      hotspotTempC: online ? [76, 84, 70][index] : 0,
      fanRpm: online ? [1450, 1620, 980][index] : 0,
    },
    fans: [{ name: "CPU Fan", rpm: online ? [1200, 1160, 1200][index] : 0 }],
    disks: [
      { mount: "C:", totalBytes: 512 * 1024 ** 3, usedBytes: 0, percent: diskC },
      ...(index % 4 === 3 ? [] : [{ mount: "D:", totalBytes: 1024 * 1024 ** 3, usedBytes: 0, percent: diskD }]),
    ],
    network: {
      downMbps: online ? [15, 15, 15][index] : 0,
      upMbps: online ? [0.3, 0.3, 0.3][index] : 0,
      ip: `192.168.1.${15 + seed}`,
      mac: `02:00:00:00:00:${String(seed).padStart(2, "0")}`,
    },
    uptimeSec: online ? 3600 * (5 + index) : 0,
  };
}

function demoComputer(index) {
  const id = `PC-${String(index + 1).padStart(2, "0")}`;
  return {
    id,
    agentId: `demo-${index + 1}`,
    name: id,
    hostname: id,
    ip: `192.168.1.${15 + index + 1}`,
    mac: `02:00:00:00:00:${String(index + 1).padStart(2, "0")}`,
    online: index < 3,
    lastSeen: nowIso(),
    agentVersion: "demo",
    platform: "windows",
    os: "Windows 11",
    metrics: makeDemoMetrics(index),
    smartShellHostId: null,
    rustDeskId: "",
    cleanupPaths: [],
    demo: true,
    createdAt: nowIso(),
    updatedAt: nowIso(),
  };
}

function firstNumber(...values) {
  for (const value of values) {
    const number = Number(value);
    if (Number.isFinite(number)) return number;
  }
  return 0;
}

function networkRates(metrics) {
  const network = metrics?.network || {};
  return {
    down: firstNumber(network.downMbps, network.down, network.rxMbps, network.downloadMbps),
    up: firstNumber(network.upMbps, network.up, network.txMbps, network.uploadMbps),
  };
}

export function flattenComputer(c) {
  const m = c.metrics || {};
  const disks = Array.isArray(m.disks) ? m.disks : [];
  const findDisk = (letter) => disks.find((d) => String(d.mount || "").toUpperCase().startsWith(letter));
  const fans = Array.isArray(m.fans) ? m.fans : [];
  const fanRpm = Math.max(0, ...fans.map((f) => Number(f.rpm) || 0), Number(m.gpu?.fanRpm) || 0);
  const diskC = findDisk("C");
  const diskD = findDisk("D");
  const network = networkRates(m);
  return {
    id: c.id,
    name: c.name || c.hostname || c.id,
    hostname: c.hostname || c.name || c.id,
    ip: c.ip || m.network?.ip || "",
    mac: c.mac || m.network?.mac || "",
    online: Boolean(c.online),
    lastSeen: c.lastSeen,
    agentVersion: c.agentVersion || "",
    platform: c.platform || "",
    os: c.os || "",
    cpuTemp: round(m.cpu?.tempC || 0),
    cpu: round(m.cpu?.loadPercent || 0),
    cpuPower: round(m.cpu?.powerW || 0, 1),
    gpuTemp: round(m.gpu?.tempC || 0),
    gpu: round(m.gpu?.loadPercent || 0),
    gpuPower: round(m.gpu?.powerW || 0, 1),
    gpuHotspot: round(m.gpu?.hotspotTempC || 0, 1),
    fan: Math.round(fanRpm),
    gpuFan: Math.round(Number(m.gpu?.fanRpm) || 0),
    diskC: round(diskC?.percent || 0),
    diskD: diskD ? round(diskD.percent || 0) : null,
    hasDiskD: Boolean(diskD),
    down: round(network.down, 2),
    up: round(network.up, 2),
    uptimeSec: Number(m.uptimeSec || 0),
    cpuName: m.cpu?.name || "",
    gpuName: m.gpu?.name || "",
    smartShellHostId: c.smartShellHostId || null,
    smartShellHost: c.smartShellHost || null,
    rustDeskId: c.rustDeskId || "",
    cleanupPaths: Array.isArray(c.cleanupPaths) ? c.cleanupPaths : [],
    powerTotal: round((Number(m.cpu?.powerW) || 0) + (Number(m.gpu?.powerW) || 0), 1),
    demo: Boolean(c.demo),
    metrics: m,
  };
}

export function createComputerStore({ dir, demo = false }) {
  const file = path.join(dir, "computers.json");
  const persisted = readJson(file, { computers: [] });
  const map = new Map();
  for (const c of persisted.computers || []) map.set(c.id, c);

  if (demo && (map.size === 0 || [...map.values()].every((c) => c.demo))) {
    map.clear();
    for (let i = 0; i < 15; i += 1) {
      const c = demoComputer(i);
      map.set(c.id, c);
    }
    persist();
  }

  function persist() {
    const computers = [...map.values()].map((c) => ({
      id: c.id,
      agentId: c.agentId,
      name: c.name,
      hostname: c.hostname,
      ip: c.ip,
      mac: c.mac,
      agentVersion: c.agentVersion,
      platform: c.platform,
      os: c.os,
      metrics: c.metrics || {},
      lastSeen: c.lastSeen,
      smartShellHostId: c.smartShellHostId,
      smartShellHost: c.smartShellHost || null,
      rustDeskId: c.rustDeskId || "",
      cleanupPaths: Array.isArray(c.cleanupPaths) ? c.cleanupPaths : [],
      demo: c.demo,
      createdAt: c.createdAt,
      updatedAt: c.updatedAt,
    }));
    writeJsonAtomic(file, { computers });
  }

  function findById(id) {
    return map.get(id) || null;
  }

  function findByAgentId(agentId) {
    return [...map.values()].find((c) => c.agentId === agentId) || null;
  }

  function upsertHello(hello, ip) {
    const agentId = hello.agentId;
    let c = findByAgentId(agentId);
    if (!c) {
      const helloMac = String(hello.mac || "").toLowerCase().replace(/[^0-9a-f]/g, "");
      c = [...map.values()].find((item) => {
        if (item.demo) return false;
        const itemMac = String(item.mac || "").toLowerCase().replace(/[^0-9a-f]/g, "");
        return Boolean(helloMac && itemMac && helloMac === itemMac);
      }) || null;
      if (c) c.agentId = agentId;
    }
    if (!c) {
      c = {
        id: agentId,
        agentId,
        name: String(hello.name || hello.hostname || agentId).trim().slice(0, 64) || agentId,
        hostname: String(hello.hostname || hello.name || agentId).trim().slice(0, 128) || agentId,
        ip: ip || hello.ip || "",
        mac: hello.mac || "",
        online: true,
        lastSeen: nowIso(),
        agentVersion: hello.version || "",
        platform: hello.platform || "",
        os: hello.os || "",
        metrics: {},
        smartShellHostId: null,
        rustDeskId: hello.rustDeskId || "",
        cleanupPaths: [],
        demo: false,
        createdAt: nowIso(),
        updatedAt: nowIso(),
      };
      map.set(c.id, c);
    } else {
      c.online = true;
      c.lastSeen = nowIso();
      c.ip = ip || hello.ip || c.ip;
      c.hostname = String(hello.hostname || c.hostname || "").trim().slice(0, 128) || c.hostname;
      c.mac = hello.mac || c.mac;
      c.agentVersion = hello.version || c.agentVersion;
      c.platform = hello.platform || c.platform;
      c.os = hello.os || c.os;
      c.rustDeskId = hello.rustDeskId || c.rustDeskId || "";
      c.updatedAt = nowIso();
    }
    persist();
    return c;
  }

  function updateMetrics(id, metrics) {
    const c = map.get(id);
    if (!c) return null;
    c.metrics = metrics || {};
    c.online = true;
    c.lastSeen = nowIso();
    c.updatedAt = nowIso();
    if (!c.ip && metrics?.network?.ip) c.ip = metrics.network.ip;
    if (!c.mac && metrics?.network?.mac) c.mac = metrics.network.mac;
    return c;
  }

  function setOnline(id, online) {
    const c = map.get(id);
    if (!c) return null;
    c.online = Boolean(online);
    c.lastSeen = nowIso();
    return c;
  }

  function update(id, patch) {
    const c = map.get(id);
    if (!c) return null;
    if (patch.rustDeskId !== undefined) c.rustDeskId = String(patch.rustDeskId || "").trim();
    if (Array.isArray(patch.cleanupPaths)) {
      c.cleanupPaths = patch.cleanupPaths
        .map((item) => String(item || "").trim())
        .filter(Boolean)
        .slice(0, 50);
    }
    c.updatedAt = nowIso();
    persist();
    return c;
  }

  function rename(id, name) {
    const c = map.get(id);
    if (!c) return null;
    const clean = String(name || "").trim().slice(0, 64);
    if (clean) c.name = clean;
    c.updatedAt = nowIso();
    persist();
    return c;
  }

  function mapSmartShell(id, hostId, host = null) {
    const c = map.get(id);
    if (!c) return null;
    c.smartShellHostId = hostId == null ? null : Number(hostId);
    c.smartShellHost = host;
    if (host?.alias) c.name = String(host.alias).trim().slice(0, 64) || c.name;
    c.updatedAt = nowIso();
    persist();
    return c;
  }

  function remove(id) {
    const c = map.get(id);
    if (!c) return false;
    map.delete(id);
    persist();
    return true;
  }

  function list() {
    return [...map.values()]
      .map(flattenComputer)
      .sort((a, b) => a.name.localeCompare(b.name, "ru", { numeric: true, sensitivity: "base" }));
  }

  function summary() {
    const all = [...map.values()];
    const online = all.filter((c) => c.online).length;
    return { total: all.length, online, offline: all.length - online };
  }

  function aggregate() {
    const online = [...map.values()].filter((c) => c.online);
    const down = online.reduce((sum, c) => sum + networkRates(c.metrics).down, 0);
    const up = online.reduce((sum, c) => sum + networkRates(c.metrics).up, 0);
    return { down: round(down, 2), up: round(up, 2), online: online.length };
  }

  function tickDemo() {
    let changed = false;
    for (const c of map.values()) {
      if (!c.demo || !c.online) continue;
      const m = c.metrics;
      const jitter = (v, amount, min, max) => Math.min(max, Math.max(min, v + (Math.random() - 0.5) * amount));
      m.cpu.tempC = Math.round(jitter(m.cpu.tempC, 4, 38, 85));
      m.cpu.loadPercent = Math.round(jitter(m.cpu.loadPercent, 18, 3, 98));
      m.gpu.tempC = Math.round(jitter(m.gpu.tempC, 5, 40, 90));
      m.gpu.loadPercent = Math.round(jitter(m.gpu.loadPercent, 22, 2, 100));
      m.fans[0].rpm = Math.round(jitter(m.fans[0].rpm, 220, 700, 2100));
      m.network.downMbps = round(jitter(m.network.downMbps, 4, 1, 90), 2);
      m.network.upMbps = round(jitter(m.network.upMbps, 0.2, 0.05, 9), 2);
      m.uptimeSec += 2;
      changed = true;
    }
    return changed;
  }

  function markStale(timeoutMs = 15000) {
    const now = Date.now();
    for (const c of map.values()) {
      if (c.demo) continue;
      if (c.online && now - new Date(c.lastSeen).getTime() > timeoutMs) c.online = false;
    }
  }

  return {
    map,
    findById,
    findByAgentId,
    upsertHello,
    updateMetrics,
    setOnline,
    rename,
    update,
    mapSmartShell,
    remove,
    list,
    summary,
    aggregate,
    tickDemo,
    markStale,
    persist,
  };
}
