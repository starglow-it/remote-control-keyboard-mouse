# Remote Input — Version 2

Control a Mac or Windows computer's keyboard and mouse from Windows 11 through
your VPS. No screen capture or video is transmitted. This version lives on
`version-2`; all three components must be updated together.

## What changed

- **Background target:** no app window or per-connection approval popup. A menu-bar
  / tray item displays the UID, connection state, Copy UID, pause, and quit.
- **Connect by UID:** enter the target UID in the controller. VPS address and
  pairing key are configured once and saved using the operating system's encryption.
- **Native Windows input capture:** low-level keyboard hooks capture Windows/Alt
  shortcuts independently of browser focus. Raw Input captures mouse deltas without
  stopping at the controller screen edge. No pointer-lock or F8 toggle is involved.
- **Native target input:** persistent Quartz helper on macOS; SendInput helper on
  Windows. The old nut-js delays, renderer event loop, and overlapping async cursor
  reads are removed. One ordered input stream handles keys, clicks, and drags.
- **Smaller mouse traffic:** adjacent movement samples combine over an 8 ms window,
  retaining total motion. Click/key boundaries flush immediately. Keyboard repeats
  are retained. Socket compression is disabled and TCP_NODELAY is enabled by ws.
- **Connection recovery:** the target reconnects automatically. Lost sessions release
  held input. The controller pauses/disconnects on failures rather than replaying a
  stale event queue. The UI shows round-trip latency through the target helper.
- **Multiple computers:** each target has its own stable UID and one controller slot.

## 1. Update the VPS

Use Node.js 22 or newer. From the repository root:

```sh
git fetch origin
git switch version-2
npm ci --ignore-scripts
npm run build --workspace server
cp server/env.example server/.env
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

Put that generated value in `server/.env` as `PAIRING_KEY`, then start the relay:

```sh
npm start --workspace server
```

Keep it running with your existing service manager. The relay binds to
`127.0.0.1:8080` by default. Configure your reverse proxy for TLS/WebSockets.
For example, with Caddy and a domain whose DNS points to this VPS:

```caddyfile
remote.example.com {
    reverse_proxy 127.0.0.1:8080
}
```

Clients use `wss://remote.example.com`. Plain `ws://` is accepted only for localhost
development. `GET /health` returns `ok`. Your existing v1 server cannot route v2 UIDs.

For Docker, build from the **repository root**:

```sh
docker build -f server/Dockerfile -t remote-input:v2 .
docker run -d --name remote-input-v2 --restart unless-stopped \
  --env-file server/.env -e HOST=0.0.0.0 \
  -p 127.0.0.1:8080:8080 remote-input:v2
```

## 2. Configure the apps once

On each computer, clone/switch to `version-2` and run these commands in the root:

```sh
npm ci
```

Copy `connection.example.json` to `connection.json` (Windows PowerShell:
`Copy-Item connection.example.json connection.json`; Mac:
`cp connection.example.json connection.json`). Set your actual VPS URL and key:

```json
{
  "url": "wss://remote.example.com",
  "key": "the-same-random-PAIRING_KEY-as-your-VPS"
}
```

This private file is excluded from Git. Build commands copy it into the app so the
target needs no setup window. Settings persist after first launch. To change saved
settings later, use the controller's Connection settings, or launch the target with
`REMOTE_INPUT_URL` and `REMOTE_INPUT_KEY` environment variables; those override saved
settings and are saved for later launches. Editing `connection.json` supplies defaults
for new installations, not an override of an existing saved configuration.

The UID is a random-looking 32-character access capability, derived from a separate
target-only identity secret. Copy/paste it; do not post it publicly. Anyone with the
VPS key and that UID can control the target while it is running and unpaused. Choose
**Change UID** to revoke a shared UID. No keyboard events are written to logs. The
VPS terminates TLS and relays input, so use a VPS you trust; this is not end-to-end
encryption against the relay itself.

## 3. Start the Mac target

Install Apple's Command Line Tools once if needed (`xcode-select --install`). Then:

```sh
npm run build
npm run build:native
npm start --workspace target-app
```

Look for **RI** in the menu bar. Open its menu to see/copy the UID. There is no main
window and no approval dialog when the controller connects. The app runs only after
you launch it and exposes pause/quit in that menu; login autostart is not installed.

**macOS permission is required once.** Open System Settings → Privacy & Security →
Accessibility and enable the target app. In development, macOS may attribute the
helper to Terminal/Electron; use the exact app or helper macOS lists. If necessary,
add `target-app/native-bin/RemoteInputMac` with the + button. Select **Retry connection
/ permissions** from the RI menu after granting access. Permission is checked without
forcing a popup. If access is missing, the target remains unavailable to controllers.

For stable permission identity, package the app, move it to `/Applications`, and
grant permission to that installed copy. Signed builds with a stable signing identity
are preferable across upgrades; unsigned/dev builds can need permission reapproval.
Neither Screen Recording permission nor macOS Sharing/Screen Sharing is needed.
The Mac must be awake, signed in, and unlocked. Accessibility restrictions imposed
by device management must be handled by the administrator.

## 4. Start the Windows controller

Run from the repository root on Windows 11:

```powershell
npm run build
npm run build:native
npm start --workspace controller-app
```

The native build uses the .NET Framework C# compiler included with Windows 11;
Visual Studio is not required. Paste the Mac UID, click **Connect**, then **Start
control**. You can also toggle with **Ctrl+Alt+F12**. Release the shortcut keys to
activate capture. While active, keyboard and mouse input go to the target, even if
the controller window loses focus. Use **Ctrl+Alt+F12** again to return to Windows.
**Ctrl+Alt+Esc** is the emergency release, also available locally on the target.

| Windows input | Mac input |
|---|---|
| Windows key | Command |
| Alt, right Alt | Left/right Option |
| Ctrl | Control |
| Win+C / Win+V | Command+C / Command+V |
| Alt+Tab | Option+Tab (use Win+Tab for Command+Tab) |
| F1–F12, including F8 | Corresponding function key |
| Esc | Esc; does not exit browser pointer lock |
| Physical letters/punctuation | Corresponding key position in the Mac's active layout |
| Print Screen / Scroll Lock / Pause | F13 / F14 / F15 |

Common volume, mute, playback, and track keys are mapped on the Mac. Hardware Fn
keys, F21–F24, and Windows-only keys may have no Mac equivalent. The target keyboard
layout determines text; use matching layouts for matching symbols. Secure OS
shortcuts (such as Ctrl+Alt+Delete and some lock combinations), UAC secure desktops,
and protected login screens cannot be captured/controlled as ordinary app input.
Windows target input cannot cross an elevation boundary into an elevated app.

To run a Windows target, use the same setup/build steps and start `target-app`
instead. Its UID and controls appear in the Windows system tray.

## Packages and checks

```sh
npm run typecheck
npm test
npm run pack:controller  # on Windows
npm run pack:target      # on the target OS
```

Packages are created in each app's `release` directory. macOS builds match the
architecture of the Mac doing the build; build on Intel/Apple silicon as needed.
GitHub Actions also produces platform packages. CI packages contain no VPS settings:
configure them once with `REMOTE_INPUT_URL` / `REMOTE_INPUT_KEY` before first launch,
or build locally with your private `connection.json`. For example, after placing
the Mac app in Applications:

```sh
REMOTE_INPUT_URL='wss://remote.example.com' REMOTE_INPUT_KEY='your-pairing-key' \
  '/Applications/Remote Input Target.app/Contents/MacOS/Remote Input Target'
```

Subsequent launches use the saved settings. On Windows, set those two environment
variables in PowerShell, then launch the target executable from that shell.

The automated tests exercise protocol validation, mouse batching, drag/key order,
UID isolation, readiness, disconnects, and replay rejection. Native platform builds
check compilation and packaging. Use [the device validation checklist](docs/Version-2-Validation.md)
to check actual mouse/keyboard behavior on your computers.

## If movement still feels delayed

The old injection bottlenecks are removed, but this version still routes every event
through the VPS over TCP/TLS. It does not implement direct WebRTC/UDP transport.
The displayed RTT includes Windows → VPS → target helper → VPS → Windows. It is
not a measurement of Mac display rendering. A high or variable RTT means network
distance, congestion, or packet loss will still be felt. Compare the same route
before/after, use wired networking where possible, and choose a VPS with low combined
latency to both computers. No application change removes intercontinental latency.

Native parent-process watchdogs release input after roughly 3 seconds without a
parent heartbeat. Relay heartbeats and controller probes detect broken network
sessions within roughly 4–6 seconds, then release input and stop capture. A healthy
socket disconnect is handled immediately. Network recovery does not resume control
automatically; reconnect and press Start control.

Platform references: [Windows low-level keyboard hooks](https://learn.microsoft.com/en-us/windows/win32/winmsg/lowlevelkeyboardproc),
[Windows Raw Input](https://learn.microsoft.com/en-us/windows/win32/inputdev/wm-input),
[Apple Accessibility permission](https://support.apple.com/guide/mac-help/allow-accessibility-apps-to-access-your-mac-mh43185/mac).
