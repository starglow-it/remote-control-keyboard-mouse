import Foundation
import AppKit
import ApplicationServices

// A persistent Quartz worker in the logged-in user's session. Input is applied
// serially; there are no automation-library sleeps or concurrent cursor reads.
func emit(_ message: [String: Any]) {
    if let bytes = try? JSONSerialization.data(withJSONObject: message) {
        FileHandle.standardOutput.write(bytes)
        FileHandle.standardOutput.write(Data([10]))
    }
}
guard AXIsProcessTrusted() else {
    emit(["type": "error", "reason": "Enable Accessibility for Remote Input Target (or this helper/Terminal in development), then choose Retry in its menu."])
    exit(1)
}

let source = CGEventSource(stateID: .privateState)
var keys = Set<CGKeyCode>()
var mediaHeld = Set<Int>()
var buttons = Set<Int>()
var caps = CGEventSource.flagsState(.combinedSessionState).contains(.maskAlphaShift)
var cursor = CGEvent(source: nil)?.location ?? .zero
var lastClick: [Int: (TimeInterval, CGPoint, Int)] = [:]
var lastInput = ProcessInfo.processInfo.systemUptime
var lastPermissionCheck = lastInput
let queueLock = NSLock()
var queued = 0
var ended = false

// Windows set-1 scan codes -> Apple physical key codes. Scan codes preserve
// punctuation, left/right modifiers, keypad, and the target's keyboard layout.
let scanKeys: [Int: CGKeyCode] = [
    0x01:53, 0x02:18, 0x03:19, 0x04:20, 0x05:21, 0x06:23, 0x07:22, 0x08:26, 0x09:28, 0x0A:25, 0x0B:29,
    0x0C:27, 0x0D:24, 0x0E:51, 0x0F:48, 0x10:12, 0x11:13, 0x12:14, 0x13:15, 0x14:17, 0x15:16,
    0x16:32, 0x17:34, 0x18:31, 0x19:35, 0x1A:33, 0x1B:30, 0x1C:36, 0x1D:59, 0x1E:0, 0x1F:1,
    0x20:2, 0x21:3, 0x22:5, 0x23:4, 0x24:38, 0x25:40, 0x26:37, 0x27:41, 0x28:39, 0x29:50,
    0x2A:56, 0x2B:42, 0x2C:6, 0x2D:7, 0x2E:8, 0x2F:9, 0x30:11, 0x31:45, 0x32:46, 0x33:43,
    0x34:47, 0x35:44, 0x36:60, 0x37:67, 0x38:58, 0x39:49, 0x3A:57, 0x3B:122, 0x3C:120, 0x3D:99,
    0x3E:118, 0x3F:96, 0x40:97, 0x41:98, 0x42:100, 0x43:101, 0x44:109, 0x45:71,
    0x47:89, 0x48:91, 0x49:92, 0x4A:78, 0x4B:86, 0x4C:87, 0x4D:88, 0x4E:69, 0x4F:83,
    0x50:84, 0x51:85, 0x52:82, 0x53:65, 0x56:10, 0x57:103, 0x58:111
]
let extendedKeys: [Int: CGKeyCode] = [0x1C:76, 0x1D:62, 0x35:75, 0x38:61, 0x47:115, 0x48:126, 0x49:116,
    0x4B:123, 0x4D:124, 0x4F:119, 0x50:125, 0x51:121, 0x52:114, 0x53:117, 0x5B:55, 0x5C:54, 0x5D:110]
let specialKeys: [Int: CGKeyCode] = [0x5B:55, 0x5C:54, 0x5D:110, 0x2C:105, 0x91:107, 0x13:113,
    0x7C:105, 0x7D:107, 0x7E:113, 0x7F:106, 0x80:64, 0x81:79, 0x82:80, 0x83:90]
// Num Lock off produces navigation VKs from non-extended keypad scan codes.
let navigationKeys: [Int: CGKeyCode] = [0x21:116,0x22:121,0x23:119,0x24:115,0x25:123,0x26:126,0x27:124,0x28:125,0x2D:114,0x2E:117]
let mediaKeys: [Int: Int] = [0xAD:7, 0xAE:1, 0xAF:0, 0xB0:17, 0xB1:18, 0xB3:16]
func postMedia(_ code: Int, _ down: Bool) {
    if down { mediaHeld.insert(code) } else { mediaHeld.remove(code) }
    let event = NSEvent.otherEvent(with: .systemDefined, location: .zero, modifierFlags: [], timestamp: 0,
        windowNumber: 0, context: nil, subtype: 8, data1: (code << 16) | (down ? 0xA00 : 0xB00), data2: -1)
    event?.cgEvent?.post(tap: .cghidEventTap)
}
let modifiers: [CGKeyCode: CGEventFlags] = [55:.maskCommand,54:.maskCommand,58:.maskAlternate,61:.maskAlternate,
    59:.maskControl,62:.maskControl,56:.maskShift,60:.maskShift]
func flags() -> CGEventFlags {
    var result: CGEventFlags = caps ? .maskAlphaShift : []
    for code in keys { if let flag = modifiers[code] { result.formUnion(flag) } }
    return result
}
func postKey(_ code: CGKeyCode, _ down: Bool) {
    let repeated = keys.contains(code)
    if down { keys.insert(code) } else { keys.remove(code) }
    if code == 57 && down && !repeated { caps.toggle() }
    guard let event = CGEvent(keyboardEventSource: source, virtualKey: code, keyDown: down) else { return }
    if modifiers[code] != nil || code == 57 { event.type = .flagsChanged }
    event.flags = flags()
    event.setIntegerValueField(.keyboardEventAutorepeat, value: down && repeated ? 1 : 0)
    event.post(tap: .cghidEventTap)
}
func constrain(_ point: CGPoint) -> CGPoint {
    var count: UInt32 = 0
    CGGetActiveDisplayList(0, nil, &count)
    var displays = [CGDirectDisplayID](repeating: 0, count: Int(count))
    CGGetActiveDisplayList(count, &displays, &count)
    var best = point, distance = Double.greatestFiniteMagnitude
    for display in displays.prefix(Int(count)) {
        let r = CGDisplayBounds(display)
        if r.contains(point) { return point }
        let candidate = CGPoint(x: min(r.maxX-1, max(r.minX, point.x)), y: min(r.maxY-1, max(r.minY, point.y)))
        let d = pow(candidate.x-point.x, 2) + pow(candidate.y-point.y, 2)
        if d < distance { best = candidate; distance = d }
    }
    return best
}
func buttonNumber(_ button: Int) -> CGMouseButton {
    // Protocol: left, middle, right, back, forward. Quartz: left, right, center...
    return CGMouseButton(rawValue: UInt32(button == 1 ? 2 : button == 2 ? 1 : button)) ?? .left
}
func postButton(_ button: Int, _ down: Bool) {
    let native = buttonNumber(button)
    let type: CGEventType = button == 0 ? (down ? .leftMouseDown : .leftMouseUp) : button == 2 ? (down ? .rightMouseDown : .rightMouseUp) : (down ? .otherMouseDown : .otherMouseUp)
    if down {
        buttons.insert(button)
        let now = ProcessInfo.processInfo.systemUptime
        var count = 1
        if let (previous, position, clicks) = lastClick[button], now-previous <= NSEvent.doubleClickInterval,
            abs(position.x-cursor.x) <= 4, abs(position.y-cursor.y) <= 4 { count = clicks + 1 }
        lastClick[button] = (now, cursor, count)
    } else { buttons.remove(button) }
    if let event = CGEvent(mouseEventSource: source, mouseType: type, mouseCursorPosition: cursor, mouseButton: native) {
        event.flags = flags()
        event.setIntegerValueField(.mouseEventClickState, value: Int64(lastClick[button]?.2 ?? 1))
        event.post(tap: .cghidEventTap)
    }
}
func releaseAll() {
    for code in Array(keys) { postKey(code, false) }
    for code in Array(mediaHeld) { postMedia(code, false) }
    for button in Array(buttons) { postButton(button, false) }
    lastClick.removeAll()
    cursor = CGEvent(source: nil)?.location ?? cursor
}
func finish(_ reason: String? = nil) {
    if ended { return }; ended = true
    releaseAll()
    if let reason = reason { emit(["type":"error", "reason":reason]) }
    exit(reason == nil ? 0 : 1)
}
func apply(_ e: [String: Any]) {
    let type = e["type"] as? String ?? ""
    let down = e["down"] as? Bool ?? false
    if type == "release" { releaseAll(); return }
    if type == "key" {
        let vk = e["vk"] as? Int ?? 0, scan = e["scan"] as? Int ?? 0
        let extended = e["extended"] as? Bool ?? false
        if let code = mediaKeys[vk] { postMedia(code, down); return }
        if let code = specialKeys[vk] ?? navigationKeys[vk] ?? (extended ? extendedKeys[scan] : scanKeys[scan]) { postKey(code, down) }
    } else if type == "move" {
        let dx = e["dx"] as? Int ?? 0, dy = e["dy"] as? Int ?? 0
        // Maintain one session cursor. CGEventPost is asynchronous: re-reading it
        // before a just-posted move has landed would lose deltas and misplace clicks.
        cursor = constrain(CGPoint(x:cursor.x+CGFloat(dx), y:cursor.y+CGFloat(dy)))
        let held = buttons.contains(0) ? 0 : buttons.contains(2) ? 2 : buttons.sorted().first
        let mouseType: CGEventType = held == nil ? .mouseMoved : held == 0 ? .leftMouseDragged : held == 2 ? .rightMouseDragged : .otherMouseDragged
        if let event = CGEvent(mouseEventSource: source, mouseType: mouseType, mouseCursorPosition: cursor, mouseButton: buttonNumber(held ?? 0)) {
            event.flags = flags()
            event.setIntegerValueField(.mouseEventDeltaX, value: Int64(dx))
            event.setIntegerValueField(.mouseEventDeltaY, value: Int64(dy))
            event.post(tap: .cghidEventTap)
        }
    } else if type == "button" { postButton(e["button"] as? Int ?? 0, down) }
    else if type == "wheel" {
        // Windows WHEEL_DELTA=120 is one notch, not 120 lines. Pixel units also
        // preserve high-resolution wheel fractions. Positive vertical means up.
        let dx = Int32(e["dx"] as? Int ?? 0), dy = Int32(e["dy"] as? Int ?? 0)
        if let event = CGEvent(scrollWheelEvent2Source: source, units: .pixel, wheelCount: 2, wheel1: dy, wheel2: -dx, wheel3: 0) {
            event.flags = flags(); event.post(tap: .cghidEventTap)
        }
    }
}
let watchdog = DispatchSource.makeTimerSource(queue: .main)
watchdog.schedule(deadline: .now()+1, repeating: 1)
watchdog.setEventHandler {
    let now = ProcessInfo.processInfo.systemUptime
    if now-lastInput > 3 { finish("Input connection timed out; held input released.") }
    if now-lastPermissionCheck > 2 {
        lastPermissionCheck = now
        if !AXIsProcessTrusted() { finish("Accessibility permission was removed. Enable it, then retry.") }
    }
}
watchdog.resume()
DispatchQueue.global(qos: .userInteractive).async {
    while let line = readLine() {
        guard line.utf8.count <= 65536, let data = line.data(using: .utf8),
              let message = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] else {
            DispatchQueue.main.async { finish("Invalid input message.") }; return
        }
        queueLock.lock(); queued += 1; let overflow = queued > 128; queueLock.unlock()
        if overflow { DispatchQueue.main.async { finish("Input queue overflow; control stopped.") }; return }
        DispatchQueue.main.async {
            queueLock.lock(); queued -= 1; queueLock.unlock()
            lastInput = ProcessInfo.processInfo.systemUptime
            switch message["type"] as? String {
            case "input":
                for event in message["events"] as? [[String: Any]] ?? [] { apply(event) }
            case "release": releaseAll()
            case "probe": emit(["type":"probe_ack", "id":message["id"] ?? 0])
            default: break
            }
        }
    }
    DispatchQueue.main.async { finish() }
}
emit(["type":"ready"])
RunLoop.main.run()
