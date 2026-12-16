const { contextBridge, ipcRenderer } = require("node:electron");

contextBridge.exposeInMainWorld("lumeDesktop", {
  platform: process.platform,
  info: () => ipcRenderer.invoke("lume:platform"),
  onCommandSearch: (callback) => ipcRenderer.on("lume:command-search", callback),
  onAbout: (callback) => ipcRenderer.on("lume:about", (_event, payload) => callback(payload)),
});
