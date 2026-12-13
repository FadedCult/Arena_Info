import { spawn } from "node:child_process";

const webPort = process.env.PORT || "12000";
const apiPort = process.env.ARENA_PORT || "12001";
const children = [];

function run(command, args, env = {}) {
  const child = spawn(command, args, {
    stdio: "inherit",
    env: { ...process.env, ...env },
    shell: process.platform === "win32",
  });
  children.push(child);
  child.on("exit", (code) => {
    if (code && code !== 0) console.error(`[dev] ${command} exited with ${code}`);
  });
  return child;
}

run(process.execPath, ["server/run.mjs"], { ARENA_PORT: apiPort, ARENA_DEMO: "1" });
run("npx", ["vite", "--port", webPort, "--strictPort"], { PORT: webPort });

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
