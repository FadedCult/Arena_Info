import { contextBridge, ipcRenderer } from "electron";

contextBridge.exposeInMainWorld("arenaDesktop", {
  getConfig: () => ipcRenderer.invoke("arena:get-config"),
});
