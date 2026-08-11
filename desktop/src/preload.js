// TermNest preload — exposes a minimal, safe IPC surface to the renderer.
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("termnest", {
  getLayout: () => ipcRenderer.invoke("layout:get"),
  saveLayout: (layout) => ipcRenderer.invoke("layout:save", layout),
  openLayout: () => ipcRenderer.invoke("layout:open"),
  openLayoutYaml: () => ipcRenderer.invoke("layout:openYaml"),
  openInventory: () => ipcRenderer.invoke("layout:inventory"),
  pickFolder: () => ipcRenderer.invoke("pick:folder"),
  getVersion: () => ipcRenderer.invoke("app:version"),
  focusWindow: () => ipcRenderer.send("win:focus"),
  startPty: (key, spec) => ipcRenderer.send("pty:start", { key, spec }),
  runDay0: (spec) => ipcRenderer.invoke("day0:run", { spec }),
  openChangelog: () => ipcRenderer.invoke("app:changelog"),
  listProfiles: () => ipcRenderer.invoke("profiles:list"),
  checkPorts: (ports) => ipcRenderer.invoke("ports:check", ports),
  openProfile: (name) => ipcRenderer.invoke("profiles:open", name),
  sendInput: (key, data) => ipcRenderer.send("pty:input", { key, data }),
  resize: (key, cols, rows) => ipcRenderer.send("pty:resize", { key, cols, rows }),
  killPty: (key) => ipcRenderer.invoke("pty:kill", { key }),
  clipRead: () => ipcRenderer.invoke("clip:read"),
  clipWrite: (text) => ipcRenderer.send("clip:write", text),
  onData: (cb) => ipcRenderer.on("pty:data", (_e, payload) => cb(payload)),
  onExit: (cb) => ipcRenderer.on("pty:exit", (_e, payload) => cb(payload)),
  onLayoutChanged: (cb) => ipcRenderer.on("layout:changed", () => cb())
});
