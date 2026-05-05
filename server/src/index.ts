import express from "express";
import http from "http";
import { WebSocketServer, WebSocket } from "ws";
import dotenv from "dotenv";

dotenv.config();

const PORT = Number(process.env.PORT ?? 8080);
const PAIRING_KEY = process.env.PAIRING_KEY;

if (!PAIRING_KEY) {
  // Do not start without explicit key.
  console.error("Missing PAIRING_KEY in environment.");
  process.exit(1);
}

type Role = "controller" | "target";

type AuthMsg = {
  type: "auth";
  role: Role;
  key: string;
};

type ServerMsg = { type: "auth_ok" } | { type: "auth_error"; reason?: string };

function safeSend(ws: WebSocket, msg: unknown) {
  if (ws.readyState !== WebSocket.OPEN) return;
  ws.send(JSON.stringify(msg));
}

function parseJson(data: WebSocket.RawData): unknown | null {
  try {
    return JSON.parse(data.toString("utf8"));
  } catch {
    return null;
  }
}

const app = express();
app.get("/health", (_req, res) => res.status(200).send("ok"));

const server = http.createServer(app);
const wss = new WebSocketServer({ server });

let controllerWs: WebSocket | null = null;
let targetWs: WebSocket | null = null;

// Heartbeat
function markAlive(ws: WebSocket) {
  (ws as any).isAlive = true;
}

const heartbeatInterval = setInterval(() => {
  for (const ws of wss.clients) {
    const isAlive = (ws as any).isAlive;
    if (isAlive === false) {
      ws.terminate();
      continue;
    }
    (ws as any).isAlive = false;
    try {
      ws.ping();
    } catch {
      // ignore
    }
  }
}, 10_000);

wss.on("close", () => clearInterval(heartbeatInterval));

wss.on("connection", (ws) => {
  markAlive(ws);
  ws.on("pong", () => markAlive(ws));

  let authed = false;
  let role: Role | null = null;

  const reject = (reason: string) => {
    const msg: ServerMsg = { type: "auth_error", reason };
    safeSend(ws, msg);
    ws.close();
  };

  ws.on("message", (data) => {
    const parsed = parseJson(data);
    if (!parsed || typeof parsed !== "object") {
      if (!authed) reject("invalid_json");
      return;
    }

    if (!authed) {
      const m = parsed as Partial<AuthMsg>;
      if (m.type !== "auth" || (m.role !== "controller" && m.role !== "target") || typeof m.key !== "string") {
        reject("invalid_auth_message");
        return;
      }
      if (m.key !== PAIRING_KEY) {
        reject("wrong_key");
        return;
      }

      // Enforce strict 1:1.
      if (m.role === "controller") {
        if (controllerWs && controllerWs.readyState === WebSocket.OPEN) {
          reject("controller_already_connected");
          return;
        }
        controllerWs = ws;
      } else {
        if (targetWs && targetWs.readyState === WebSocket.OPEN) {
          reject("target_already_connected");
          return;
        }
        targetWs = ws;
      }

      authed = true;
      role = m.role;
      const ok: ServerMsg = { type: "auth_ok" };
      safeSend(ws, ok);
      return;
    }

    // Forward controller -> target only.
    if (role === "controller") {
      if (!targetWs || targetWs.readyState !== WebSocket.OPEN) return;
      // Do not log or inspect content (no keystroke logging).
      targetWs.send(data.toString());
    }
  });

  ws.on("close", () => {
    if (ws === controllerWs) controllerWs = null;
    if (ws === targetWs) targetWs = null;
  });

  ws.on("error", () => {
    if (ws === controllerWs) controllerWs = null;
    if (ws === targetWs) targetWs = null;
  });
});

server.listen(PORT, () => {
  console.log(`Relay server listening on http://0.0.0.0:${PORT}`);
});
