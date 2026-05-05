# Remote Input Relay (MVP)

Minimal **remote keyboard + mouse control** over the internet.

**Architecture:** Controller App → Relay Server → Target App

## Safety (mandatory)
- Target app shows a clear **“Remote Control Active”** banner
- Target requires **manual approval** before control starts
- Visible **CONNECT / DISCONNECT** buttons
- **Panic hotkey (Target): `Ctrl + Alt + Esc`** disconnects immediately
- No autostart, no persistence, no stealth

---

## Monorepo structure
- `server/` – Node.js + TypeScript relay (Express + ws)
- `controller-app/` – Electron + TypeScript (captures input)
- `target-app/` – Electron + TypeScript (executes input via `@nut-tree-fork/nut-js`)

---

## 1) Relay Server

### Setup
```sh
cd server
npm install

# This repo includes `server/env.example` (same contents as a typical `.env.example`).
# Create your own `.env`:
cp env.example .env
```

### Run (dev)
```sh
npm run dev
```

### Run (prod)
```sh
npm run build
npm start
```

### Health check
- `GET http://localhost:8080/health` → `ok`

Environment:
- `PORT` (default `8080`)
- `PAIRING_KEY` (required)

---

## 2) Controller App

### Setup / Run
```sh
cd controller-app
npm install
npm run dev
```

In the Controller window:
1. Enter **Server URL** (example: `ws://localhost:8080`)
2. Enter **Pairing Key** (must match server)
3. Click **CONNECT**
4. Press **F8** to toggle sending input
   - When enabled, click inside the app to lock the pointer and send relative mouse movement

---

## 3) Target App

### Setup / Run
```sh
cd target-app
npm install
npm run dev
```

In the Target window:
1. Enter **Server URL**
2. Enter **Pairing Key**
3. Click **CONNECT**
4. Approve the prompt **“Allow remote control?”**

When active, the app shows a large **REMOTE CONTROL ACTIVE** banner.

**Panic hotkey:** `Ctrl + Alt + Esc` (disconnects immediately)

---

## WebSocket protocol
Client sends immediately after connect:
```json
{ "type": "auth", "role": "controller" | "target", "key": "shared-secret" }
```
Server replies:
```json
{ "type": "auth_ok" }
```
or
```json
{ "type": "auth_error" }
```

Event messages (controller → target):
```json
{ "type": "mouse_move", "dx": 1, "dy": -2 }
{ "type": "mouse_down", "button": "left" }
{ "type": "mouse_up", "button": "left" }
{ "type": "scroll", "delta": 120 }
{ "type": "key_down", "key": "a" }
{ "type": "key_up", "key": "a" }
```

---

## Deploy server to a VPS (basic)
**Recommended:** put the server behind a reverse proxy that terminates TLS and forwards WebSockets (WSS).

### Docker (server)
```sh
cd server
docker build -t remote-input-relay:latest .
docker run -d --name remote-input-relay \
  -p 8080:8080 \
  -e PORT=8080 \
  -e PAIRING_KEY=change-me \
  remote-input-relay:latest
```

### WSS notes
- In production, use `wss://...` (TLS).
- Easiest approach: Caddy/Nginx/Traefik in front, proxying to `http://127.0.0.1:8080`.

---

## Notes / Limitations (intentional MVP)
- Strict **1 controller + 1 target** per server instance
- No rooms, no multi-user
- No screen sharing, file transfer, clipboard sync, etc.
- Minimal key mapping (common keys + letters/digits). Unmapped keys are ignored.
