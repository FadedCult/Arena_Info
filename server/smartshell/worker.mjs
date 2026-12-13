import { createGraphQLClient, SmartShellAuthError } from "./graphql-client.mjs";
import { getOperation } from "./operations.mjs";
import { CLUB_QUERY, HOSTS_QUERY, LOGIN_MUTATION, MY_CLUBS_QUERY, USER_CLUBS_QUERY } from "./queries.mjs";

let config = {
  endpoint: "https://billing.smartshell.gg/api/graphql",
  syncIntervalSec: 120,
  autoConnect: true,
  clubId: null,
};
let credentials = { phone: "", password: "" };
let tokens = null;
let client = null;
let syncTimer = null;
let status = {
  enabled: false,
  configured: false,
  authorized: false,
  club: null,
  lastSyncAt: null,
  lastError: null,
  nextSyncAt: null,
  hostCount: 0,
  endpoint: config.endpoint,
  stale: false,
};
let cache = { updatedAt: null, club: null, hosts: [], error: null };

function ipc(message) {
  if (process.send) process.send(message);
}

function log(level, message, meta = null) {
  ipc({ type: "log", payload: { level, message, meta } });
}

function sendStatus(extra = {}) {
  status = { ...status, ...extra, endpoint: config.endpoint, configured: Boolean(credentials.phone && credentials.password) };
  ipc({ type: "status", payload: status });
}

function sendCache() {
  ipc({ type: "cache", payload: cache });
}

function tokenValid() {
  return Boolean(tokens?.access_token && tokens.expires_at && tokens.expires_at > Date.now() + 5_000);
}

function createClient() {
  client = createGraphQLClient({
    endpoint: config.endpoint,
    logger: ({ level, message, meta }) => log(level, message, meta),
  });
  return client;
}

function normalizeClub(raw) {
  if (!raw) return null;
  return {
    id: raw.id ?? null,
    name: raw.name ?? "",
    address: raw.address ?? "",
    city: raw.city ?? "",
    currency: raw.currency?.title ?? raw.currency?.id ?? "",
    phone: raw.club_phone ?? "",
    hostCount: Number(raw.host_count) || 0,
    availableHostCount: Number(raw.available_host_count) || 0,
    deposit: raw.deposit ?? null,
    discount: raw.discount ?? null,
  };
}

function normalizePhone(value) {
  const raw = String(value || "").trim();
  if (raw.includes("@")) return raw;
  const digits = raw.replace(/\D/g, "");
  if (digits.length === 11 && digits.startsWith("8")) return `7${digits.slice(1)}`;
  return digits || raw;
}

function normalizeHosts(raw) {
  return (Array.isArray(raw) ? raw : []).map((h) => ({
    id: Number(h.id),
    groupId: h.group_id ?? null,
    typeId: h.type_id ?? null,
    type: h.type ?? "",
    alias: h.alias ?? "",
    ip: h.ip_addr ?? "",
    mac: h.mac_addr ?? "",
    dnsName: h.dns_name ?? "",
    position: h.position ?? null,
    coordX: h.coord_x ?? null,
    coordY: h.coord_y ?? null,
    inService: Boolean(h.in_service),
    online: Boolean(h.online),
    shellMode: h.shell_mode ?? "",
    locked: Boolean(h.locked),
    adminCalledAt: h.admin_called_at ?? null,
  }));
}

async function fetchUserClubs(creds) {
  const gqlClient = client || createClient();
  const data = await gqlClient.request({
    query: USER_CLUBS_QUERY,
    operationName: "UserClubs",
    variables: {
      login: normalizePhone(creds.phone),
      password: String(creds.password || ""),
    },
  });
  return (Array.isArray(data.userClubs) ? data.userClubs : [])
    .map((club) => Number(club?.id))
    .filter(Number.isFinite);
}

async function login(creds = credentials, { persist = true } = {}) {
  if (!creds?.phone || !creds?.password) {
    status.authorized = false;
    status.lastError = "Не заполнены телефон и пароль SmartShell";
    sendStatus();
    throw new Error(status.lastError);
  }
  if (!config.clubId) {
    const available = await fetchUserClubs(creds);
    if (!available.length) {
      throw new SmartShellAuthError("SmartShell не вернул доступные клубы. Проверьте телефон и пароль.");
    }
    config = { ...config, clubId: available[0] };
  }
  const gql = client || createClient();
  const data = await gql.request({
    query: LOGIN_MUTATION,
    operationName: "Login",
    variables: {
      login: normalizePhone(creds.phone),
      password: String(creds.password),
      companyId: config.clubId ? Number(config.clubId) : null,
    },
  });
  const token = data.login;
  if (!token?.access_token) throw new SmartShellAuthError("SmartShell не вернул access_token");
  tokens = {
    access_token: token.access_token,
    refresh_token: token.refresh_token || null,
    token_type: token.token_type || "Bearer",
    expires_at: Date.now() + (Number(token.expires_in) || 86_400) * 1000 - 30_000,
  };
  status.authorized = true;
  status.lastError = null;
  if (persist) ipc({ type: "tokens", payload: tokens });
  log("info", "Авторизация SmartShell выполнена");
  sendStatus();
  return tokens;
}

async function ensureToken(force = false) {
  if (!force && tokenValid()) return tokens.access_token;
  await login();
  return tokens.access_token;
}

async function gql(query, variables = {}, { operationName = null, auth = true } = {}) {
  const gqlClient = client || createClient();
  let token = null;
  if (auth) token = await ensureToken();
  try {
    return await gqlClient.request({ query, variables, token, operationName });
  } catch (err) {
    if (auth && err instanceof SmartShellAuthError) {
      token = await ensureToken(true);
      return gqlClient.request({ query, variables, token, operationName });
    }
    throw err;
  }
}

async function fetchClub() {
  if (!config.clubId) return null;
  try {
    const data = await gql(CLUB_QUERY, { id: Number(config.clubId) }, { operationName: "Club" });
    return normalizeClub(data.myClub);
  } catch (err) {
    log("warn", "Не удалось получить карточку клуба, пробуем список клубов", { error: err.message });
  }
  const data = await gql(MY_CLUBS_QUERY, {}, { operationName: "MyClubs" });
  const clubs = Array.isArray(data.myClubs) ? data.myClubs : [];
  return normalizeClub(clubs.find((c) => Number(c.id) === Number(config.clubId)) || clubs[0] || null);
}

async function sync() {
  if (!status.enabled) return status;
  try {
    const data = await gql(HOSTS_QUERY, {}, { operationName: "HostsOverview" });
    const hosts = normalizeHosts(data.hostsOverview);
    let club = status.club;
    try {
      club = await fetchClub();
    } catch (err) {
      log("warn", "Информация о клубе SmartShell недоступна", { error: err.message });
    }
    const updatedAt = new Date().toISOString();
    cache = { updatedAt, club, hosts, error: null };
    status = {
      ...status,
      authorized: true,
      club,
      hostCount: hosts.length,
      lastSyncAt: updatedAt,
      lastError: null,
      nextSyncAt: new Date(Date.now() + config.syncIntervalSec * 1000).toISOString(),
      stale: false,
    };
    sendCache();
    sendStatus();
    log("info", `SmartShell: получено хостов ${hosts.length}`);
  } catch (err) {
    status.lastError = err.message;
    status.stale = true;
    status.nextSyncAt = new Date(Date.now() + config.syncIntervalSec * 1000).toISOString();
    if (err instanceof SmartShellAuthError) status.authorized = false;
    cache = { ...cache, error: err.message };
    sendCache();
    sendStatus();
    log("error", `SmartShell sync: ${err.message}`, { code: err.code || null });
  }
  return status;
}

function schedule() {
  if (syncTimer) clearInterval(syncTimer);
  syncTimer = null;
  if (!status.enabled) return;
  syncTimer = setInterval(() => {
    sync().catch((err) => log("error", `SmartShell sync: ${err.message}`));
  }, Math.max(60, Number(config.syncIntervalSec) || 120) * 1000);
  syncTimer.unref?.();
}

async function testConnection({ phone, password, clubId }) {
  const old = { config: { ...config }, credentials: { ...credentials }, tokens, client, status: { ...status } };
  try {
    credentials = { phone: String(phone || "").trim(), password: String(password || "") };
    tokens = null;
    client = createClient();

    const available = await fetchUserClubs(credentials);
    if (!available.length) {
      throw new SmartShellAuthError("SmartShell не вернул доступные клубы. Проверьте телефон и пароль.");
    }

    const requested = clubId ? Number(clubId) : config.clubId ? Number(config.clubId) : null;
    if (requested && !available.includes(requested)) {
      throw new SmartShellAuthError(
        `Club ID ${requested} не найден. Доступные клубы: ${available.join(", ")}.`,
      );
    }

    config = { ...config, clubId: requested || available[0] };
    await login(credentials, { persist: false });
    const data = await gql(HOSTS_QUERY, {}, { operationName: "HostsOverview" });
    const hosts = normalizeHosts(data.hostsOverview);
    let club = null;
    try {
      club = await fetchClub();
    } catch {
      club = null;
    }
    return { ok: true, club, hostsCount: hosts.length, hosts };
  } finally {
    config = old.config;
    credentials = old.credentials;
    tokens = old.tokens;
    client = old.client;
    status = old.status;
    sendStatus();
  }
}

async function executeOperation(name, args) {
  const operation = getOperation(name);
  const data = await gql(operation.mutation, operation.variables(args || {}), { operationName: name });
  log("info", `SmartShell: выполнена операция ${name}`, { args });
  return data;
}

async function start() {
  status.enabled = Boolean(config.enabled);
  status.configured = Boolean(credentials.phone && credentials.password);
  sendStatus();
  if (!status.enabled || !status.configured) return;
  if (config.autoConnect) {
    try {
      if (!tokenValid()) await login();
      else status.authorized = true;
      await sync();
    } catch (err) {
      status.authorized = false;
      status.lastError = err.message;
      status.stale = true;
      sendStatus();
      log("error", `SmartShell авторизация: ${err.message}`, { code: err.code || null });
    }
  }
  schedule();
}

process.on("message", async (msg) => {
  if (!msg || typeof msg !== "object") return;
  try {
    if (msg.type === "init") {
      config = { ...config, ...(msg.payload?.config || {}) };
      credentials = { ...credentials, ...(msg.payload?.credentials || {}) };
      tokens = msg.payload?.tokens || null;
      if (msg.payload?.cache) cache = msg.payload.cache;
      client = createClient();
      status.enabled = Boolean(config.enabled);
      status.configured = Boolean(credentials.phone && credentials.password);
      status.authorized = tokenValid();
      status.club = cache.club || null;
      status.hostCount = cache.hosts?.length || 0;
      status.lastSyncAt = cache.updatedAt || null;
      status.stale = Boolean(cache.error);
      sendStatus();
      sendCache();
      await start();
      ipc({ type: "ready" });
      return;
    }
    if (msg.type === "test") {
      const result = await testConnection(msg.payload || {});
      ipc({ type: "result", id: msg.id, ok: true, data: result });
      return;
    }
    if (msg.type === "sync") {
      const result = await sync();
      ipc({ type: "result", id: msg.id, ok: true, data: result });
      return;
    }
    if (msg.type === "operation") {
      const result = await executeOperation(msg.payload?.name, msg.payload?.args);
      ipc({ type: "result", id: msg.id, ok: true, data: result });
      return;
    }
    if (msg.type === "status") {
      ipc({ type: "result", id: msg.id, ok: true, data: status });
      return;
    }
    if (msg.type === "disable") {
      status.enabled = false;
      status.nextSyncAt = null;
      if (syncTimer) clearInterval(syncTimer);
      syncTimer = null;
      sendStatus();
      ipc({ type: "result", id: msg.id, ok: true, data: status });
      return;
    }
    if (msg.type === "shutdown") {
      if (syncTimer) clearInterval(syncTimer);
      process.exit(0);
    }
  } catch (err) {
    log("error", err.message, { code: err.code || null });
    if (msg.id) ipc({ type: "result", id: msg.id, ok: false, error: err.message, code: err.code || null });
  }
});

process.on("uncaughtException", (err) => {
  log("error", `SmartShell worker: ${err.message}`);
});
process.on("unhandledRejection", (err) => {
  log("error", `SmartShell worker rejection: ${err?.message || err}`);
});
