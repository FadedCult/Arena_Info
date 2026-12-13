import { spawn } from "node:child_process";
import http from "node:http";

const webPort = process.env.PORT || "12000";
const apiPort = process.env.ARENA_PORT || "17001";
const children = [];

function run(command, args, env = {}) {
  const child = spawn(command, args, {
    stdio: "inherit",
    env: { ...process.env, ...env },
    shell: process.platform === "win32",
  });
  children.push(child);
  child.on("exit", (code) => {
    if (code && code !== 0) console.error(`[electron-dev] ${command} exited with ${code}`);
  });
  return child;
}

function waitFor(url, timeoutMs = 30_000) {
  const started = Date.now();
  return new Promise((resolve, reject) => {
    const attempt = () => {
      const request = http.get(url, (response) => {
        response.resume();
        if (response.statusCode && response.statusCode < 500) return resolve();
        retry();
      });
      request.on("error", retry);
      request.setTimeout(1500, () => request.destroy());
    };
    const retry = () => {
      if (Date.now() - started > timeoutMs) return reject(new Error(`Vite did not start at ${url}`));
      setTimeout(attempt, 500);
    };
    attempt();
  });
}

run("npx", ["vite", "--port", webPort, "--strictPort"], {
  PORT: webPort,
  ARENA_API_TARGET: `http://127.0.0.1:${apiPort}`,
});

try {
  await waitFor(`http://127.0.0.1:${webPort}/`);
  run("npx", ["electron", "."], {
    ARENA_DEV_URL: `http://127.0.0.1:${webPort}`,
    ARENA_PORT: apiPort,
    ARENA_DEMO: "1",
  });
} catch (error) {
  console.error(`[electron-dev] ${error.message}`);
  for (const child of children) child.kill("SIGTERM");
  process.exit(1);
}

function shutdown() {
  for (const child of children) {
    try {
      child.kill("SIGTERM");
    } catch {
      // ignore
    }
  }
  process.exit(0);
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
