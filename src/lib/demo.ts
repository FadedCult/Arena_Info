import type { ArenaState, Pc } from "./types";

const disks: [number, number | null][] = [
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

const onlineValues = [
  { cpuTemp: 54, cpu: 13, cpuPower: 62, gpuTemp: 65, gpu: 80, gpuPower: 145, gpuHotspot: 76, fan: 1200, gpuFan: 1450, down: 15, up: 0.3 },
  { cpuTemp: 54, cpu: 22, cpuPower: 78, gpuTemp: 71, gpu: 89, gpuPower: 178, gpuHotspot: 84, fan: 1160, gpuFan: 1620, down: 15, up: 0.3 },
  { cpuTemp: 54, cpu: 7, cpuPower: 48, gpuTemp: 65, gpu: 14, gpuPower: 72, gpuHotspot: 70, fan: 1200, gpuFan: 980, down: 15, up: 0.3 },
];

function demoPc(index: number): Pc {
  const id = `PC-${String(index + 1).padStart(2, "0")}`;
  const online = index < 3;
  const values = onlineValues[index] || { cpuTemp: 0, cpu: 0, cpuPower: 0, gpuTemp: 0, gpu: 0, gpuPower: 0, gpuHotspot: 0, fan: 0, gpuFan: 0, down: 0, up: 0 };
  const [diskC, diskD] = disks[index];
  return {
    id,
    name: id,
    hostname: id,
    ip: `192.168.1.${16 + index}`,
    mac: `02:00:00:00:00:${String(index + 1).padStart(2, "0")}`,
    online,
    lastSeen: new Date().toISOString(),
    agentVersion: "demo",
    platform: "win32",
    os: "Windows 11",
    cpuTemp: values.cpuTemp,
    cpu: values.cpu,
    cpuPower: values.cpuPower,
    gpuTemp: values.gpuTemp,
    gpu: values.gpu,
    gpuPower: values.gpuPower,
    gpuHotspot: values.gpuHotspot,
    fan: values.fan,
    gpuFan: values.gpuFan,
    powerTotal: values.cpuPower + values.gpuPower,
    diskC,
    diskD: index % 4 === 3 ? null : diskD,
    hasDiskD: index % 4 !== 3,
    down: values.down,
    up: values.up,
    uptimeSec: online ? 3600 * (5 + index) : 0,
    cpuName: index % 2 ? "Intel Core i5-12400" : "Intel Core i7-12700",
    gpuName: index % 2 ? "NVIDIA RTX 3060" : "NVIDIA RTX 4060",
    smartShellHostId: null,
    smartShellHost: null,
    demo: true,
    metrics: {},
  };
}

export function makeDemoState(): ArenaState {
  const computers = Array.from({ length: 15 }, (_, index) => demoPc(index));
  return {
    now: new Date().toISOString(),
    version: "1.0.0",
    app: { demo: true, language: "ru" },
    server: {
      port: 17001,
      configuredPort: 17001,
      host: "0.0.0.0",
      addresses: [{ name: "Ethernet", address: "192.168.1.10" }],
      baseUrl: "http://192.168.1.10:17001",
      lanAdminEnabled: false,
    },
    summary: { total: 15, online: 3, offline: 12 },
    aggregate: { down: 45, up: 0.9, online: 3 },
    computers,
    smartshell: {
      enabled: false,
      configured: false,
      authorized: false,
      club: null,
      hostCount: 0,
      lastSyncAt: null,
      lastError: null,
      stale: false,
      endpoint: "https://billing.smartshell.gg/api/graphql",
      workerRunning: false,
    },
    install: {
      command:
        'powershell -NoProfile -ExecutionPolicy Bypass -Command "& ([scriptblock]::Create((iwr \'http://192.168.1.10:17001/install/agent.ps1\' -UseBasicParsing).Content)) -Server \'http://192.168.1.10:17001\' -Key \'agent-key\'"',
      baseUrl: "http://192.168.1.10:17001",
    },
  };
}
