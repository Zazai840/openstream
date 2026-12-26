// The macOS half of drive.mjs: real key events, and what another app shows.
// Needs Accessibility for whatever launched it, the same grant `npm run doctor` reads.
import AppKit
import ApplicationServices

func fail(_ message: String) -> Never {
    FileHandle.standardError.write((message + "\n").data(using: .utf8)!)
    exit(1)
}

// NSWorkspace's frontmost app can go stale in a process with no run loop, so ask Accessibility.
func frontPid() -> pid_t? {
    var app: CFTypeRef?
    guard AXUIElementCopyAttributeValue(AXUIElementCreateSystemWide(), kAXFocusedApplicationAttribute as CFString, &app) == .success,
          let element = app else { return NSWorkspace.shared.frontmostApplication?.processIdentifier }
    var pid: pid_t = 0
    AXUIElementGetPid(element as! AXUIElement, &pid)
    return pid
}

func postOption(down: Bool) {
    guard let event = CGEvent(keyboardEventSource: nil, virtualKey: 58, keyDown: down) else { fail("could not make a key event") }
    event.type = .flagsChanged
    event.flags = down ? .maskAlternate : []
    event.post(tap: .cghidEventTap)
}

let arguments = Array(CommandLine.arguments.dropFirst())
let pid = arguments.count > 1 ? pid_t(arguments[1]) ?? 0 : 0

switch arguments.first {
case "front":
    print(frontPid() ?? 0)
case "idle":
    print(CGEventSource.secondsSinceLastEventType(.combinedSessionState, eventType: CGEventType(rawValue: ~0)!))
case "hold-option":
    // hold-option <pid> <ms>: refuses unless that app is in front, since the words land in the front app.
    guard arguments.count > 2, let ms = UInt32(arguments[2]) else { fail("usage: hold-option <pid> <ms>") }
    guard frontPid() == pid else { fail("app \(pid) is not in front, so nothing was pressed") }
    postOption(down: true)
    usleep(ms * 1000)
    postOption(down: false)
case "text":
    var focused: CFTypeRef?
    var value: CFTypeRef?
    guard AXUIElementCopyAttributeValue(AXUIElementCreateApplication(pid), kAXFocusedUIElementAttribute as CFString, &focused) == .success,
          AXUIElementCopyAttributeValue(focused as! AXUIElement, kAXValueAttribute as CFString, &value) == .success
    else { fail("could not read the focused field of app \(pid)") }
    print(value as? String ?? "")
case "window":
    // window <pid> [overlay]: an ordinary window, or the pill that floats above them.
    let layer = arguments.last == "overlay" ? 3 : 0  // the menu bar icon is a window too, on layer 25
    let windows = CGWindowListCopyWindowInfo([.optionOnScreenOnly], kCGNullWindowID) as? [[String: Any]] ?? []
    guard let window = windows.first(where: { $0[kCGWindowOwnerPID as String] as? pid_t == pid && $0[kCGWindowLayer as String] as? Int == layer }),
          let id = window[kCGWindowNumber as String] as? Int else { fail("app \(pid) has no window on screen") }
    print(id)
default:
    fail("usage: mac front|idle|hold-option|text|window")
}
