export type Pc = {
  id: string;
  name: string;
  hostname: string;
  ip: string;
  mac: string;
  online: boolean;
  lastSeen: string;
  agentVersion: string;
  platform: string;
  os: string;
  cpuTemp: number;
  cpu: number;
  cpuPower?: number;
  gpuTemp: number;
  gpu: number;
  gpuPower?: number;
  gpuHotspot?: number;
  fan: number;
  gpuFan?: number;
  powerTotal?: number;
  diskC: number;
  diskD: number | null;
  hasDiskD: boolean;
  down: number;
  up: number;
  uptimeSec: number;
  cpuName: string;
  gpuName: string;
  smartShellHostId: number | null;
  smartShellHost: { id?: number; alias?: string; online?: boolean; inService?: boolean } | null;
  rustDeskId?: string;
  cleanupPaths?: string[];
  demo: boolean;
  metrics: Record<string, unknown>;
};

export type Summary = { total: number; online: number; offline: number };
export type Aggregate = { down: number; up: number; online: number };

export type SmartShellClub = {
  id?: number | null;
  name?: string;
  address?: string;
  city?: string;
  currency?: string;
  phone?: string;
  hostCount?: number;
  availableHostCount?: number;
  deposit?: number | string | null;
  discount?: number | null;
};

export type SmartShellHost = {
  id: number;
  alias: string;
  position?: number | null;
  groupId?: number | null;
  typeId?: number | null;
  type?: string;
  ip?: string;
  mac?: string;
  dnsName?: string;
  online: boolean;
  inService: boolean;
  shellMode?: string;
  locked?: boolean;
  adminCalledAt?: string | null;
};

export type SmartShellStatus = {
  enabled: boolean;
  configured: boolean;
  authorized: boolean;
  club: SmartShellClub | null;
  hosts?: SmartShellHost[];
  hostCount: number;
  lastSyncAt: string | null;
  lastError: string | null;
  nextSyncAt?: string | null;
  stale: boolean;
  endpoint: string;
  phone?: string;
  clubId?: number | null;
  workerRunning: boolean;
  updatedAt?: string | null;
};

export type ArenaState = {
  now: string;
  version: string;
  app: { demo: boolean; language: string };
  server: {
    port: number;
    configuredPort: number;
    host: string;
    addresses: { name: string; address: string }[];
    baseUrl: string;
    lanAdminEnabled: boolean;
  };
  summary: Summary;
  aggregate: Aggregate;
  computers: Pc[];
  smartshell: SmartShellStatus;
  install: { command: string; baseUrl: string; exeAvailable?: boolean };
};

export type LogEntry = {
  id: string;
  ts: string;
  level: "info" | "warn" | "error" | "debug";
  category: string;
  action: string;
  message: string;
  computerId: string | null;
  computerName: string | null;
  meta: Record<string, unknown> | null;
};

export type LogsResponse = {
  date: string;
  total: number;
  items: LogEntry[];
};

export type SettingsResponse = {
  server: {
    port: number;
    host: string;
    telemetryIntervalSec: number;
    allowLanAdmin: boolean;
    agentKey: string;
    extensionToken: string;
  };
  smartshell: {
    enabled: boolean;
    endpoint: string;
    syncIntervalSec: number;
    autoConnect: boolean;
    clubId: number | null;
    phone?: string;
  };
  rustdesk: { path: string; args: string };
  app: { demo: boolean; language: string; minimizeToTray: boolean; startWithSystem: boolean };
  install: { command: string; baseUrl: string; exeAvailable?: boolean };
};

export type AdminSocket = {
  send: (message: unknown) => void;
  close: () => void;
};

export type ScreenFrame = {
  computerId: string;
  data: string;
  width: number;
  height: number;
  ts: number;
};
