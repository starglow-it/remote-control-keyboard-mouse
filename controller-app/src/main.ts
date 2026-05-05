import { app, BrowserWindow } from "electron";
import path from "node:path";

let win: BrowserWindow | null = null;

function createWindow() {
  win = new BrowserWindow({
    width: 520,
    height: 560,
    webPreferences: {
      nodeIntegration: true,
      contextIsolation: false
    }
  });

  // dist/index.html is copied by scripts/copy-static.js
  win.loadFile(path.join(__dirname, "index.html"));

  win.on("closed", () => {
    win = null;
  });
}

app.whenReady().then(() => {
  createWindow();

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
