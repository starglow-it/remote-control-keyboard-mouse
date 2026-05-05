import { app, BrowserWindow, globalShortcut } from "electron";
import path from "node:path";

let win: BrowserWindow | null = null;

function createWindow() {
  win = new BrowserWindow({
    width: 560,
    height: 620,
    webPreferences: {
      nodeIntegration: true,
      contextIsolation: false
    }
  });

  win.loadFile(path.join(__dirname, "index.html"));

  win.on("closed", () => {
    win = null;
  });
}

app.whenReady().then(() => {
  createWindow();

  // Panic hotkey: Ctrl + Alt + Esc
  globalShortcut.register("Control+Alt+Escape", () => {
    if (win && !win.isDestroyed()) {
      win.webContents.send("panic");
    }
  });

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("will-quit", () => {
  globalShortcut.unregisterAll();
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
