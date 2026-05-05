type Role = "controller" | "target";

type AuthMsg = {
  type: "auth";
  role: Role;
  key: string;
};

type AuthOk = { type: "auth_ok" };

type AuthErr = { type: "auth_error"; reason?: string };

type MouseButton = "left" | "middle" | "right";

type OutgoingEvent =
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
const sendStatusEl = document.getElementById("sendStatus") as HTMLDivElement;
const captureEl = document.getElementById("capture") as HTMLDivElement;

urlEl.value = "ws://localhost:8080";

let ws: WebSocket | null = null;
let authed = false;
let sendingEnabled = false;

function setStatus(text: string) {
  statusEl.textContent = text;
}

function setSendingStatus() {
  sendStatusEl.textContent = `Sending: ${sendingEnabled ? "ON" : "OFF"} (press F8)`;
  captureEl.classList.toggle("active", sendingEnabled);
  if (!sendingEnabled && document.pointerLockElement) {
    document.exitPointerLock();
  }
}

function canSend() {
  return ws && ws.readyState === WebSocket.OPEN && authed && sendingEnabled;
}

function safeSend(msg: AuthMsg | OutgoingEvent) {
  if (!ws || ws.readyState !== WebSocket.OPEN) return;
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

  ws = new WebSocket(url);

  ws.addEventListener("open", () => {
    const auth: AuthMsg = { type: "auth", role: "controller", key };
    safeSend(auth);
  });

  ws.addEventListener("message", (ev) => {
    let msg: AuthOk | AuthErr | null = null;
    try {
      msg = JSON.parse(String(ev.data));
    } catch {
      return;
    }

    if (msg && msg.type === "auth_ok") {
      authed = true;
      setStatus("Connected (authed)");
      connectBtn.disabled = true;
      disconnectBtn.disabled = false;
      return;
    }

    if (msg && msg.type === "auth_error") {
      setStatus(`Auth error${msg.reason ? `: ${msg.reason}` : ""}`);
      ws?.close();
    }
  });

  ws.addEventListener("close", () => {
    ws = null;
    authed = false;
    connectBtn.disabled = false;
    disconnectBtn.disabled = true;
    setStatus("Disconnected");
  });

  ws.addEventListener("error", () => {
    setStatus("Connection error");
  });
}

function disconnect() {
  ws?.close();
}

function mapButton(button: number): MouseButton | null {
  if (button === 0) return "left";
  if (button === 1) return "middle";
  if (button === 2) return "right";
  return null;
}

connectBtn.addEventListener("click", connect);
disconnectBtn.addEventListener("click", disconnect);

// Toggle sending with F8
window.addEventListener("keydown", (e) => {
  if (e.key === "F8") {
    sendingEnabled = !sendingEnabled;
    setSendingStatus();
    e.preventDefault();
    return;
  }

  if (!canSend()) return;

  if (e.repeat) return;

  const msg: OutgoingEvent = { type: "key_down", key: e.key };
  safeSend(msg);
});

window.addEventListener("keyup", (e) => {
  if (!canSend()) return;
  const msg: OutgoingEvent = { type: "key_up", key: e.key };
  safeSend(msg);
});

captureEl.addEventListener("click", async () => {
  if (!sendingEnabled) return;
  // Needed for relative mouse movement.
  await captureEl.requestPointerLock();
});

captureEl.addEventListener("mousemove", (e) => {
  if (!canSend()) return;
  if (document.pointerLockElement !== captureEl) return;

  const dx = (e as MouseEvent).movementX;
  const dy = (e as MouseEvent).movementY;

  if (dx === 0 && dy === 0) return;

  const msg: OutgoingEvent = { type: "mouse_move", dx, dy };
  safeSend(msg);
});

captureEl.addEventListener("mousedown", (e) => {
  if (!canSend()) return;
  const btn = mapButton(e.button);
  if (!btn) return;
  const msg: OutgoingEvent = { type: "mouse_down", button: btn };
  safeSend(msg);
});

captureEl.addEventListener("mouseup", (e) => {
  if (!canSend()) return;
  const btn = mapButton(e.button);
  if (!btn) return;
  const msg: OutgoingEvent = { type: "mouse_up", button: btn };
  safeSend(msg);
});

captureEl.addEventListener(
  "wheel",
  (e) => {
    if (!canSend()) return;
    const msg: OutgoingEvent = { type: "scroll", delta: e.deltaY };
    safeSend(msg);
  },
  { passive: true }
);

setSendingStatus();
setStatus("Disconnected");
