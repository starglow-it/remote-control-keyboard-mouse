import { mouse, keyboard, Button, Key, Point } from "@nut-tree-fork/nut-js";

const { ipcRenderer } = require("electron") as typeof import("electron");

type Role = "controller" | "target";

type AuthMsg = {
  type: "auth";
  role: Role;
  key: string;
};

type AuthOk = { type: "auth_ok" };

type AuthErr = { type: "auth_error"; reason?: string };

type MouseButton = "left" | "middle" | "right";

type IncomingEvent =
  | { type: "mouse_move"; dx: number; dy: number }
  | { type: "mouse_down"; button: MouseButton }
  | { type: "mouse_up"; button: MouseButton }
  | { type: "scroll"; delta: number }
  | { type: "key_down"; key: string }
  | { type: "key_up"; key: string };

const urlEl = document.getElementById("url") as HTMLInputElement;
const keyEl = document.getElementById("key") as HTMLInputElement;
const connectBtn = document.getElementById("connect") as HTMLButtonElement;
const disconnectBtn = document.getElementById("disconnect") as HTMLButtonElement;
const statusEl = document.getElementById("status") as HTMLDivElement;
const activeBannerEl = document.getElementById("activeBanner") as HTMLDivElement;

urlEl.value = "ws://localhost:8080";

let ws: WebSocket | null = null;
let authed = false;
let controlActive = false;

function setStatus(text: string) {
  statusEl.textContent = text;
}

function setActive(active: boolean) {
  controlActive = active;
  activeBannerEl.classList.toggle("on", active);
}

function safeSendAuth() {
  if (!ws || ws.readyState !== WebSocket.OPEN) return;
  const msg: AuthMsg = { type: "auth", role: "target", key: keyEl.value };
  ws.send(JSON.stringify(msg));
}

function connect() {
  if (ws && ws.readyState === WebSocket.OPEN) return;

  const url = urlEl.value.trim();
  const key = keyEl.value;
  if (!url || !key) {
    setStatus("Missing URL or key");
    return;
  }

  setStatus("Connecting...");
  authed = false;
  setActive(false);

  ws = new WebSocket(url);

  ws.addEventListener("open", () => {
    safeSendAuth();
  });

  ws.addEventListener("message", async (ev) => {
    // Auth messages come as JSON objects. Input events also come as JSON.
    let msg: any;
    try {
      msg = JSON.parse(String(ev.data));
    } catch {
      return;
    }

    if (msg && msg.type === "auth_ok") {
      authed = true;
      setStatus("Connected (authed). Awaiting approval...");
      connectBtn.disabled = true;
      disconnectBtn.disabled = false;

      // Manual approval requirement
      const ok = window.confirm("Allow remote control?");
      if (!ok) {
        setStatus("Remote control denied by user. Disconnecting...");
        disconnect();
        return;
      }

      setActive(true);
      setStatus("Connected. Remote Control Active");
      return;
    }

    if (msg && msg.type === "auth_error") {
      const m = msg as AuthErr;
      setStatus(`Auth error${m.reason ? `: ${m.reason}` : ""}`);
      disconnect();
      return;
    }

    // Input events
    if (!authed || !controlActive) return;

    await handleIncoming(msg as IncomingEvent);
  });

  ws.addEventListener("close", () => {
    ws = null;
    authed = false;
    setActive(false);
    connectBtn.disabled = false;
    disconnectBtn.disabled = true;
    setStatus("Disconnected");
  });

  ws.addEventListener("error", () => {
    setStatus("Connection error");
  });
}

function disconnect() {
  try {
    ws?.close();
  } catch {
    // ignore
  }
}

function mapButton(btn: MouseButton): Button {
  if (btn === "left") return Button.LEFT;
  if (btn === "middle") return Button.MIDDLE;
  return Button.RIGHT;
}

function lookupKey(name: string): Key | null {
  const anyKey = Key as any;
  if (typeof anyKey[name] === "number") return anyKey[name] as Key;
  return null;
}

function mapKey(k: string): Key | null {
  // Letters
  if (k.length === 1 && /[a-zA-Z]/.test(k)) {
    return lookupKey(k.toUpperCase());
  }

  // Digits
  if (k.length === 1 && /[0-9]/.test(k)) {
    return lookupKey(`Num${k}`) ?? lookupKey(`D${k}`) ?? lookupKey(k);
  }

  const special: Record<string, string[]> = {
    " ": ["Space"],
    Enter: ["Enter"],
    Escape: ["Escape"],
    Backspace: ["Backspace"],
    Tab: ["Tab"],
    Delete: ["Delete"],
    Insert: ["Insert"],
    Home: ["Home"],
    End: ["End"],
    PageUp: ["PageUp"],
    PageDown: ["PageDown"],
    ArrowUp: ["Up", "ArrowUp"],
    ArrowDown: ["Down", "ArrowDown"],
    ArrowLeft: ["Left", "ArrowLeft"],
    ArrowRight: ["Right", "ArrowRight"],
    Shift: ["LeftShift", "Shift"],
    Control: ["LeftControl", "Control"],
    Alt: ["LeftAlt", "Alt"],
    Meta: ["LeftSuper", "LeftMeta", "Super", "Meta"],
    CapsLock: ["CapsLock"],
    F1: ["F1"],
    F2: ["F2"],
    F3: ["F3"],
    F4: ["F4"],
    F5: ["F5"],
    F6: ["F6"],
    F7: ["F7"],
    F8: ["F8"],
    F9: ["F9"],
    F10: ["F10"],
    F11: ["F11"],
    F12: ["F12"]
  };

  for (const cand of special[k] ?? []) {
    const mapped = lookupKey(cand);
    if (mapped !== null) return mapped;
  }

  return null;
}

async function handleIncoming(ev: IncomingEvent) {
  switch (ev.type) {
    case "mouse_move": {
      if (typeof ev.dx !== "number" || typeof ev.dy !== "number") return;
      const pos = await mouse.getPosition();
      await mouse.setPosition(new Point(pos.x + ev.dx, pos.y + ev.dy));
      return;
    }
    case "mouse_down": {
      await mouse.pressButton(mapButton(ev.button));
      return;
    }
    case "mouse_up": {
      await mouse.releaseButton(mapButton(ev.button));
      return;
    }
    case "scroll": {
      const delta = typeof ev.delta === "number" ? ev.delta : 0;
      const amount = Math.max(1, Math.min(500, Math.round(Math.abs(delta))));
      if (delta > 0) await mouse.scrollDown(amount);
      else if (delta < 0) await mouse.scrollUp(amount);
      return;
    }
    case "key_down": {
      const mapped = mapKey(ev.key);
      if (!mapped) return;
      await keyboard.pressKey(mapped);
      return;
    }
    case "key_up": {
      const mapped = mapKey(ev.key);
      if (!mapped) return;
      await keyboard.releaseKey(mapped);
      return;
    }
  }
}

connectBtn.addEventListener("click", connect);
disconnectBtn.addEventListener("click", disconnect);

// Panic from main process globalShortcut
ipcRenderer.on("panic", () => {
  setStatus("PANIC: disconnected");
  disconnect();
});

// Renderer-level fallback panic (only works while focused)
window.addEventListener("keydown", (e) => {
  if (e.ctrlKey && e.altKey && e.key === "Escape") {
    setStatus("PANIC: disconnected");
    disconnect();
  }
});

setStatus("Disconnected");
setActive(false);
