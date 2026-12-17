const { app, BrowserWindow, Menu, globalShortcut, shell, ipcMain } = require("electron");
const path = require("node:path");

const APP_URL = process.env.LUME_APP_URL || "https://lume.local/app";
let mainWindow = null;

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 880,
    minHeight: 600,
    title: "Lume Workspace",
    backgroundColor: "#F3F3EF",
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: true,
    },
  });
  mainWindow.loadURL(APP_URL);
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith("https://") || url.startsWith("http://")) void shell.openExternal(url);
    return { action: "deny" };
  });
  mainWindow.on("closed", () => {
    mainWindow = null;
  });
}

function buildMenu() {
  const template = [
    {
      label: "Arquivo",
      submenu: [
        { label: "Nova janela", accelerator: "CmdOrCtrl+Shift+N", click: createWindow },
        { label: "Recarregar", accelerator: "CmdOrCtrl+R", role: "reload" },
        { type: "separator" },
        { label: "Sair", role: "quit" },
      ],
    },
    {
      label: "Editar",
      submenu: [
        { label: "Desfazer", role: "undo" },
        { label: "Refazer", role: "redo" },
        { type: "separator" },
        { label: "Cortar", role: "cut" },
        { label: "Copiar", role: "copy" },
        { label: "Colar", role: "paste" },
        {
          label: "Busca / Command Search",
          accelerator: "CmdOrCtrl+K",
          click: () => mainWindow?.webContents.send("lume:command-search"),
        },
      ],
    },
    {
      label: "Visualizar",
      submenu: [
        {
          label: "Modo offline (recarregar shell)",
          click: () => mainWindow?.webContents.session.clearCache().then(() => mainWindow?.reload()),
        },
        { label: "Tela cheia", role: "togglefullscreen" },
        { label: "Ferramentas de desenvolvedor", accelerator: "CmdOrCtrl+Shift+I", role: "toggleDevTools" },
      ],
    },
    {
      label: "Ajuda",
      submenu: [
        {
          label: "Sobre o Lume",
          click: () => mainWindow?.webContents.send("lume:about", { version: app.getVersion(), license: "MIT" }),
        },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

app.whenReady().then(() => {
  app.setAsDefaultProtocolClient("lume");
  createWindow();
  if (process.env.LUME_SMOKE_EXIT_MS) {
    const smokeUrl = APP_URL;
    setTimeout(() => {
      console.log("LUME_DESKTOP_SMOKE_OK", smokeUrl, mainWindow?.webContents.getURL() ?? "sem-janela");
      app.quit();
    }, Number(process.env.LUME_SMOKE_EXIT_MS));
  }
  buildMenu();
  globalShortcut.register("CommandOrControl+Shift+Space", () => mainWindow?.show());
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("open-url", (event, url) => {
  event.preventDefault();
  if (url.startsWith("lume://") && mainWindow) {
    const pathPart = url.replace(/^lume:\/\//, "");
    void mainWindow.loadURL(`${APP_URL.replace(/\/app.*$/, "")}/app/${pathPart}`);
  }
});

app.on("second-instance", (_event, argv) => {
  const deepLink = argv.find((arg) => arg.startsWith("lume://"));
  if (deepLink && mainWindow)
    void mainWindow.loadURL(`${APP_URL.replace(/\/app.*$/, "")}/app/${deepLink.replace(/^lume:\/\//, "")}`);
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  }
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
app.on("will-quit", () => globalShortcut.unregisterAll());

ipcMain.handle("lume:platform", () => ({
  platform: process.platform,
  version: app.getVersion(),
  offlineCache: path.join(app.getPath("userData"), "Cache"),
}));
