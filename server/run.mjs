import os from "node:os";
import path from "node:path";
import { createArenaServer } from "./index.mjs";

const port = Number(process.env.ARENA_PORT || process.env.PORT || 17001);
const demo = process.env.ARENA_DEMO === "1" || process.env.ARENA_DEMO === "true";
const userDataDir = process.env.ARENA_DATA_DIR || path.join(os.homedir(), ".arena-info");

const arena = createArenaServer({ userDataDir, demo, requestedPort: port });

arena
  .start()
  .then((actualPort) => {
    console.log(`[arena] server: http://127.0.0.1:${actualPort}`);
    console.log(`[arena] data:   ${userDataDir}`);
    console.log(`[arena] demo:   ${demo}`);
  })
  .catch((err) => {
    console.error("[arena] failed to start:", err);
    process.exitCode = 1;
  });

async function shutdown() {
  try {
    await arena.stop();
  } finally {
    process.exit(0);
  }
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
