# Version 2 validation

Automated checks: `npm run typecheck`, `npm test`, `npm run build`.
The GitHub Actions workflow also compiles the Windows and macOS helpers and packages
desktop apps. A compiled package does not establish real-device input correctness.

Before relying on this version, use a Windows 11 controller and an unlocked Mac:

1. Start the target. It should create no app window, no connection approval dialog,
   and no Dock icon. Its menu must show a persistent UID and an accurate online,
   permission-required, active, or paused status. Copy UID, quit, reopen, and compare.
2. Remove Accessibility access. Connection must remain unavailable. Enable access,
   retry from the menu, and verify the target becomes online without granting Screen
   Recording or using AppleScript to automate System Settings.
3. Connect from Windows, start control, and move continuously for 30 seconds. Compare
   the displayed RTT with the old version on the same VPS and network. Test a 125 Hz
   and a 1,000 Hz mouse. Observe screen edges and each attached display.
4. Test left/right/middle buttons, back/forward if supported by the Mac app, double
   click, click-and-drag text, drag windows, vertical/horizontal wheels, and trackpad.
5. Verify Windows key opens Mac Command shortcuts without opening the local Start
   menu. Test Win+C/V, Win+Tab, Alt, Ctrl, both Shift keys, Ctrl+Shift selection, and
   holding one Shift while releasing the other. Press/release shortcuts repeatedly.
6. Type letters, numbers, punctuation, shifted symbols, navigation keys, keypad with
   Num Lock on/off, Caps Lock, F1–F12 (including F8), and a held repeating key. Test
   the actual keyboard layout and input language used on the target.
7. Press Ctrl+Alt+F12 to pause/resume and Ctrl+Alt+Esc to stop during a drag and while
   modifiers are down. The target must release them. Local input must work again.
8. Kill the controller, stop the VPS, disconnect Wi-Fi, and put either machine to
   sleep, each while a key/button is held. Release must occur within the documented
   watchdog interval. The target may reconnect; control must require a new explicit
   connection/start from the controller.
9. Restore the network, reconnect, and test immediately. Old mouse movements and
   key presses must not replay. A second controller for the UID must receive busy.
10. Repeat the input/disconnect checks with a Windows target if that mode is used.

Known limits: this version relays through the VPS over TCP/TLS; it does not use a
direct WebRTC/UDP path. RTT, congestion, and packet loss still affect response.
Windows secure attention / lock combinations, secure desktops, firmware Fn keys,
and keys without a Mac equivalent cannot all be forwarded as ordinary input.
The Mac helper works in the signed-in, unlocked GUI session, not the FileVault
preboot screen or macOS login window.
