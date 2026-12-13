import { app, BrowserWindow, ipcMain, safeStorage, shell } from "electron";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createArenaServer } from "../server/index.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
let mainWindow = null;
let arena = null;
let localUrl = "";

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });
}

function resetWindowZoom() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const contents = mainWindow.webContents;
  if (contents.getZoomFactor() !== 1) contents.setZoomFactor(1);
  if (contents.getZoomLevel() !== 0) contents.setZoomLevel(0);
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1600,
    height: 900,
    minWidth: 360,
    minHeight: 640,
    backgroundColor: "#0e0f14",
    title: "Arena Info",
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, "preload.mjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      zoomFactor: 1,
    },
  });

  mainWindow.once("ready-to-show", () => mainWindow.show());
  mainWindow.webContents.on("did-finish-load", resetWindowZoom);
  mainWindow.webContents.on("zoom-changed", resetWindowZoom);
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith("http://") || url.startsWith("https://")) shell.openExternal(url);
    return { action: "deny" };
  });

  const devUrl = process.env.ARENA_DEV_URL;
  if (devUrl) {
    mainWindow.loadURL(devUrl);
  } else if (localUrl) {
    // The bundled server serves the same dist files over HTTP, which keeps
    // module scripts and fonts working without file:// CORS restrictions.
    mainWindow.loadURL(localUrl);
  } else {
    mainWindow.loadFile(path.join(__dirname, "..", "dist", "index.html"));
  }
}

ipcMain.handle("arena:get-config", () => ({
  backendUrl: localUrl,
  isElectron: true,
  version: app.getVersion(),
  platform: process.platform,
}));

app.whenReady().then(async () => {
  app.setAppUserModelId("ru.arena.info");
  const demo = process.env.ARENA_DEMO === "1";
  arena = createArenaServer({
    userDataDir: app.getPath("userData"),
    safeStorage,
    demo,
    requestedPort: Number(process.env.ARENA_PORT || 17001),
  });
  try {
    const port = await arena.start();
    localUrl = `http://127.0.0.1:${port}`;
  } catch (err) {
    console.error("[arena] backend failed", err);
    localUrl = "http://127.0.0.1:17001";
  }
  createWindow();
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});

let quitting = false;
app.on("before-quit", async (event) => {
  if (quitting || !arena) return;
  event.preventDefault();
  quitting = true;
  try {
    await arena.stop();
  } finally {
    app.exit(0);
  }
});
