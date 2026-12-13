import { RateLimiter } from "./rate-limiter.mjs";

export class SmartShellError extends Error {
  constructor(message, { code = "SMARTSHELL_ERROR", status = 0, retryable = false, details = null } = {}) {
    super(message);
    this.name = "SmartShellError";
    this.code = code;
    this.status = status;
    this.retryable = retryable;
    this.details = details;
  }
}

export class SmartShellAuthError extends SmartShellError {
  constructor(message = "Авторизация SmartShell отклонена", details = null) {
    super(message, { code: "SMARTSHELL_AUTH", status: 401, retryable: false, details });
    this.name = "SmartShellAuthError";
  }
}

const AUTH_MESSAGE = /(token|auth|unauthor|forbidden|expired|jwt|access|permitted)/i;

function authDetail(body) {
  if (Array.isArray(body?.errors)) {
    const messages = body.errors.map((error) => error?.message).filter(Boolean);
    if (messages.length) return messages.join("; ");
  }
  return body?.message || body?.error || (body?.raw ? String(body.raw).slice(0, 300) : "");
}

function requestUrl(endpoint, operationName) {
  if (!operationName) return endpoint;
  try {
    const url = new URL(endpoint);
    url.searchParams.set("op", operationName);
    return url.toString();
  } catch {
    return endpoint;
  }
}

export function createGraphQLClient({ endpoint, logger = null, maxPerMinute = 18 }) {
  const limiter = new RateLimiter({ maxPerMinute, minIntervalMs: Math.ceil(60_000 / maxPerMinute) + 250 });

  async function rawRequest({ query, variables = {}, token = null, operationName = null, timeoutMs = 20_000 }) {
    const headers = {
      "content-type": "application/json",
      accept: "application/json",
      "accept-language": "ru-RU,ru;q=0.9,en;q=0.8",
      origin: "https://admin.smartshell.gg",
      referer: "https://admin.smartshell.gg/",
      "user-agent":
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
    };
    if (token) headers.authorization = `Bearer ${token}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(requestUrl(endpoint, operationName), {
        method: "POST",
        headers,
        body: JSON.stringify(operationName ? { query, variables, operationName } : { query, variables }),
        signal: controller.signal,
      });
      const text = await res.text();
      let body = null;
      try {
        body = text ? JSON.parse(text) : null;
      } catch {
        body = { raw: text.slice(0, 500) };
      }
      if (res.status === 401 || res.status === 403) {
        const detail = authDetail(body);
        throw new SmartShellAuthError(
          `SmartShell отклонил токен${operationName ? ` (${operationName})` : ""}${detail ? `: ${detail}` : ""}`,
          body,
        );
      }
      if (res.status === 429) {
        throw new SmartShellError("SmartShell: превышен лимит запросов", {
          code: "SMARTSHELL_RATE_LIMIT",
          status: 429,
          retryable: true,
          details: body,
        });
      }
      if (!res.ok) {
        throw new SmartShellError(`SmartShell HTTP ${res.status}`, {
          code: "SMARTSHELL_HTTP",
          status: res.status,
          retryable: res.status >= 500,
          details: body,
        });
      }
      if (Array.isArray(body?.errors) && body.errors.length) {
        const message = body.errors.map((e) => e.message).filter(Boolean).join("; ");
        const codes = body.errors.map((e) => Number(e.extensions?.code)).filter(Number.isFinite);
        if (codes.some((code) => code === 401 || code === 403) || AUTH_MESSAGE.test(message)) {
          throw new SmartShellAuthError(message, body.errors);
        }
        throw new SmartShellError(message || "SmartShell GraphQL error", {
          code: "SMARTSHELL_GRAPHQL",
          status: res.status,
          retryable: false,
          details: body.errors,
        });
      }
      return body?.data ?? {};
    } catch (err) {
      if (err.name === "AbortError") {
        throw new SmartShellError("SmartShell не ответил вовремя", {
          code: "SMARTSHELL_TIMEOUT",
          retryable: true,
        });
      }
      if (err instanceof SmartShellError) throw err;
      throw new SmartShellError(`SmartShell недоступен: ${err.message}`, {
        code: "SMARTSHELL_NETWORK",
        retryable: true,
      });
    } finally {
      clearTimeout(timer);
    }
  }

  async function request(options) {
    let attempt = 0;
    for (;;) {
      try {
        return await limiter.schedule(() => rawRequest(options));
      } catch (err) {
        attempt += 1;
        const retryable = err.retryable && attempt < 3;
        logger?.({ level: retryable ? "warn" : "error", message: err.message, meta: { attempt, code: err.code } });
        if (!retryable) throw err;
        const delay = Math.min(8000, 1000 * 2 ** (attempt - 1)) + Math.random() * 300;
        await new Promise((resolve) => setTimeout(resolve, delay));
      }
    }
  }

  return { request, limiter };
}
