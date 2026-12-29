import AccessibilityInjection
import ApplicationServices
import AppKit
import Foundation
import IOKit.hid

func eprint(_ message: String) {
    FileHandle.standardError.write((message + "\n").data(using: .utf8)!)
}

// stdout carries protocol only - every line here must be one JSON object.
func emit(_ dict: [String: Any]) {
    guard let data = try? JSONSerialization.data(withJSONObject: dict),
          let line = String(data: data, encoding: .utf8) else {
        eprint("accessibility-helper: failed to serialise a reply, dropping it")
        return
    }
    print(line)
    fflush(stdout)
}

// Input Monitoring as macOS answers right now. IOHIDCheckAccess is a passive
// query - it does not claim the grant, so it can't clash with the hotkey
// helper's event tap.
func inputMonitoringState() -> String {
    switch IOHIDCheckAccess(kIOHIDRequestTypeListenEvent) {
    case kIOHIDAccessTypeGranted: return "granted"
    case kIOHIDAccessTypeDenied: return "denied"
    default: return "unknown"
    }
}

// One-shot modes. A fresh process asks macOS afresh: the long-running helper
// answers AXIsProcessTrusted() from a per-process cache that only clears when
// a system notice lands on the main run loop. The app asks a throwaway process
// rather than waiting for that notice (see electron/permissionProbe.js).
// Only an explicit onboarding action runs the prompt modes.
let arguments = CommandLine.arguments
if arguments.count >= 2 {
    switch arguments[1] {
    case "--check":
        emit(["accessibility": AXIsProcessTrusted(), "inputMonitoring": inputMonitoringState()])
        exit(0)
    case "--request":
        switch arguments.count >= 3 ? arguments[2] : "" {
        case "accessibility":
            let options: NSDictionary = [kAXTrustedCheckOptionPrompt.takeRetainedValue() as String: true]
            _ = AXIsProcessTrustedWithOptions(options)
        case "inputMonitoring":
            _ = IOHIDRequestAccess(kIOHIDRequestTypeListenEvent)
        default:
            eprint("accessibility-helper: --request takes accessibility or inputMonitoring")
            exit(2)
        }
        exit(0)
    default:
        eprint("accessibility-helper: unknown option \(arguments[1])")
        exit(2)
    }
}

// Connects this process to the window server. Without that connection the
// system-wide AX read of the focused app always fails with -25204, and the
// first dictation is filed under whichever app was in front before.
_ = NSApplication.shared

let tracker = RealAppSwitchTracker()

let config = Config()
let focusResolver = RealFocusResolver(tracker: tracker, log: eprint)
let engine = InjectionEngine(
    config: config,
    focusResolver: focusResolver,
    paster: RealClipboardPaster(restoreMs: config.restoreMs, log: eprint),
    typer: RealKeyTyper(),
    tracker: tracker,
    log: eprint
)

// Keep workspace activation delivery on the main run loop even while a
// command is blocked on stdin, AX, or waiting for the front app to settle.
let commands = DispatchQueue(label: "accessibility-helper.stdin")
commands.async {
    emit(["event": "ready"])

    // One reply per command, tagged with the caller's id, in stdin order.
    while let line = readLine(strippingNewline: true) {
        guard !line.isEmpty,
              let data = line.data(using: .utf8),
              let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let id = obj["id"] as? String,
              let cmd = obj["cmd"] as? String else {
            eprint("accessibility-helper: ignoring malformed request: \(line)")
            continue
        }

        switch cmd {
        case "context":
            guard let context = focusResolver.focusContext(
                deadlineMs: config.axDeadlineMs,
                budgetMs: config.axReadyBudgetMs
            ) else {
                // Post-#181 a not-ready AX tree no longer lands here - it comes
                // back as a context with axReady:false. This nil now means the
                // tracker has no frontmost app or it carries no bundle id.
                // trusted is included so a lost Accessibility grant (#46/#88)
                // is distinguishable from a genuinely missing frontmost app.
                emit([
                    "id": id,
                    "status": "error",
                    "reason": "no frontmost application",
                    "trusted": AXIsProcessTrusted(),
                ])
                continue
            }
            emit([
                "id": id,
                "status": "ok",
                "bundleId": context.bundleId,
                "isOneLineField": context.isOneLineField,
                // #181: false when the focused element never became AX-ready and
                // isOneLineField is the safe default rather than the real role.
                "axReady": context.axReady,
            ])
        case "insert", "inject":
            guard let text = obj["text"] as? String, !text.isEmpty else {
                emit(["id": id, "status": "error", "reason": "insert requires non-empty \"text\""])
                continue
            }
            // #355: the bundle id the caller resolved when the dictation
            // started, if it sent one. Optional - a caller that doesn't know
            // about this gets the old behaviour, no abort check at all.
            let expectedBundleId = obj["expectedBundleId"] as? String
            var reply = engine.decide(text: text, expectedBundleId: expectedBundleId).replyFields
            reply["id"] = id
            emit(reply)
        case "selection":
            // #17: a get-only read of the focused field's current selection,
            // used at push-to-talk key-down to tell a voice edit from an
            // ordinary dictation. No settle guard, no injection.
            guard let context = focusResolver.selectionContext(
                deadlineMs: config.axDeadlineMs,
                budgetMs: config.axReadyBudgetMs
            ) else {
                emit(["id": id, "status": "error", "reason": "focused element unavailable"])
                continue
            }
            if context.selectedText.isEmpty {
                emit(["id": id, "status": "empty"])
                continue
            }
            emit([
                "id": id,
                "status": "ok",
                "text": context.selectedText,
                "bundleId": context.bundleId,
                "isOneLineField": context.isOneLineField,
            ])
        default:
            emit(["id": id, "status": "error", "reason": "unknown command \"\(cmd)\""])
        }
    }
    exit(0)
}

// Hold the run loop open without launching or activating an app window.
RunLoop.main.add(Port(), forMode: .default)
RunLoop.main.run()
