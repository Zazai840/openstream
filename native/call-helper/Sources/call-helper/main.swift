import AppKit
import ApplicationServices
import CallDetection
import CoreAudio
import Foundation

// Call helper: notices when a call app takes the mic and records both sides
// of a call on request.
//
// Protocol: stdio, newline-delimited JSON. stdout carries protocol only;
// diagnostics go to stderr.
//   in:  {"cmd":"detect","enabled":true}
//        {"id":"1","cmd":"record","dir":"/abs/dir","bundleId":"us.zoom.xos"}
//        {"id":"2","cmd":"stop"}
//   out: {"event":"ready","supported":true}
//        {"event":"call-started","bundleId":"...","name":"..."} / {"event":"call-ended"}
//        {"event":"recording-stopped","reason":"stop|call-ended|input-closed","micPath":..,"appPath":..|null,"micSeconds":..,"appSeconds":..}
//        {"id":"1","status":"ok","appTrack":true,"warning":".."} or {"id":"1","status":"error","reason":".."}
// CLI: --check prints {"systemAudio":"granted|denied|unknown|unsupported"};
//      --request systemAudio raises the macOS prompt.
// Permissions: Accessibility (window titles of browsers) and, for the tap,
// System Audio Recording, both held by the app that launched this process.

let pollSeconds = 2.0
// Ten seconds without the mic before a call counts as ended.
let missesBeforeEnd = 5

func emit(_ object: [String: Any]) {
    guard let data = try? JSONSerialization.data(withJSONObject: object), let line = String(data: data, encoding: .utf8) else { return }
    print(line)
    // stdout is a pipe, so it is fully buffered unless flushed.
    fflush(stdout)
}

// MARK: - System Audio Recording permission

// There is no public API to read this grant. AudioCap and similar tools call
// the private TCC functions below; if they are missing the answer is "unknown".
func systemAudioStatus(request: Bool) -> String {
    guard #available(macOS 14.4, *) else { return "unsupported" }
    guard let handle = dlopen("/System/Library/PrivateFrameworks/TCC.framework/Versions/A/TCC", RTLD_NOW) else { return "unknown" }
    typealias Preflight = @convention(c) (CFString, CFDictionary?) -> Int
    typealias Request = @convention(c) (CFString, CFDictionary?, @escaping @convention(block) (Bool) -> Void) -> Void
    guard let preflightSymbol = dlsym(handle, "TCCAccessPreflight") else { return "unknown" }
    let service = "kTCCServiceAudioCapture" as CFString
    let preflight = unsafeBitCast(preflightSymbol, to: Preflight.self)
    if request, preflight(service, nil) != 0, let requestSymbol = dlsym(handle, "TCCAccessRequest") {
        let semaphore = DispatchSemaphore(value: 0)
        unsafeBitCast(requestSymbol, to: Request.self)(service, nil) { _ in semaphore.signal() }
        _ = semaphore.wait(timeout: .now() + 60)
    }
    switch preflight(service, nil) {
    case 0: return "granted"
    case 1: return "denied"
    default: return "unknown"
    }
}

let arguments = CommandLine.arguments
if arguments.contains("--check") {
    emit(["systemAudio": systemAudioStatus(request: false)])
    exit(0)
}
if let index = arguments.firstIndex(of: "--request"), arguments.count > index + 1, arguments[index + 1] == "systemAudio" {
    emit(["systemAudio": systemAudioStatus(request: true)])
    exit(0)
}

// MARK: - Browser window titles

func windowTitles(bundleId: String) -> [String] {
    guard AXIsProcessTrusted() else { return [] }
    var titles: [String] = []
    for app in NSRunningApplication.runningApplications(withBundleIdentifier: bundleId) {
        let element = AXUIElementCreateApplication(app.processIdentifier)
        var windows: CFTypeRef?
        guard AXUIElementCopyAttributeValue(element, kAXWindowsAttribute as CFString, &windows) == .success,
              let list = windows as? [AXUIElement] else { continue }
        for window in list {
            var title: CFTypeRef?
            if AXUIElementCopyAttributeValue(window, kAXTitleAttribute as CFString, &title) == .success, let text = title as? String {
                titles.append(text)
            }
        }
    }
    return titles
}

func appName(_ bundleId: String) -> String {
    NSRunningApplication.runningApplications(withBundleIdentifier: bundleId).first?.localizedName ?? bundleId
}

// MARK: - Recording session

@available(macOS 14.4, *)
final class Session {
    let mic: MicRecorder
    let tap: AppTapRecorder?
    let micPath: String
    let appPath: String?

    init(mic: MicRecorder, tap: AppTapRecorder?, micPath: String, appPath: String?) {
        self.mic = mic; self.tap = tap; self.micPath = micPath; self.appPath = appPath
    }

    func finish(reason: String) {
        let micSeconds = mic.stop()
        let appSeconds = tap?.stop()
        emit([
            "event": "recording-stopped",
            "reason": reason,
            "micPath": micPath,
            "appPath": appPath as Any? ?? NSNull(),
            "micSeconds": micSeconds,
            "appSeconds": appSeconds as Any? ?? NSNull(),
        ])
    }
}

// All state below is touched only on the main queue.
var detecting = false
var detector = CallDetector(endAfterMisses: missesBeforeEnd)
var session: Any?

@available(macOS 14.4, *)
func startRecording(id: String, dir: String, bundleId: String) {
    if session != nil { emit(["id": id, "status": "error", "reason": "already recording"]); return }
    do {
        try FileManager.default.createDirectory(atPath: dir, withIntermediateDirectories: true)
        let micPath = (dir as NSString).appendingPathComponent("mic.wav")
        let appPath = (dir as NSString).appendingPathComponent("app.wav")
        let mic = try MicRecorder(url: URL(fileURLWithPath: micPath))
        try mic.start()

        // Without the tap the call is still recorded, mic only: the UI says so.
        var tap: AppTapRecorder?
        var warning: String?
        do {
            let candidate = try AppTapRecorder(url: URL(fileURLWithPath: appPath))
            let processes = audioProcesses().filter { CallRules.baseBundleId($0.bundleId) == bundleId }.map(\.objectID)
            try candidate.start(processObjectIDs: processes)
            tap = candidate
        } catch {
            warning = "\(error)"
            eprint("call-helper: app audio not recorded: \(error)")
            try? FileManager.default.removeItem(atPath: appPath)
        }
        session = Session(mic: mic, tap: tap, micPath: micPath, appPath: tap == nil ? nil : appPath)
        var reply: [String: Any] = ["id": id, "status": "ok", "appTrack": tap != nil]
        if let warning { reply["warning"] = warning }
        emit(reply)
    } catch {
        emit(["id": id, "status": "error", "reason": "\(error)"])
    }
}

@available(macOS 14.4, *)
func stopRecording(reason: String) {
    guard let current = session as? Session else { return }
    session = nil
    current.finish(reason: reason)
    // Detection was switched off during the recording, so the detector was
    // kept only to see the call end; forget the call now.
    if !detecting { detector = CallDetector(endAfterMisses: missesBeforeEnd) }
}

@available(macOS 14.4, *)
func pollOnce() {
    // With detection off the poll still runs while recording, to see the call
    // end; it just announces nothing new.
    guard detecting || session != nil else { return }
    let open = audioProcesses().filter(\.isRunningInput).map(\.bundleId)
    let current = CallRules.activeCallApp(micOpenBundleIds: open, ongoing: detector.activeBundleId, titles: windowTitles)
    guard let event = detector.tick(current: current) else { return }
    switch event {
    case .started(let bundleId):
        guard detecting else { return }
        emit(["event": "call-started", "bundleId": bundleId, "name": appName(bundleId)])
    case .ended:
        emit(["event": "call-ended"])
        stopRecording(reason: "call-ended")
    }
}

// MARK: - Main loop

if #available(macOS 14.4, *) {
    let stdinQueue = DispatchQueue(label: "call-helper.stdin")
    stdinQueue.async {
        while let line = readLine() {
            guard let data = line.data(using: .utf8),
                  let message = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                  let command = message["cmd"] as? String else { continue }
            DispatchQueue.main.async {
                let id = message["id"] as? String ?? ""
                switch command {
                case "detect":
                    detecting = message["enabled"] as? Bool ?? false
                    if !detecting && session == nil { detector = CallDetector(endAfterMisses: missesBeforeEnd) }
                case "record":
                    if let dir = message["dir"] as? String, let bundleId = message["bundleId"] as? String {
                        startRecording(id: id, dir: dir, bundleId: bundleId)
                    } else {
                        emit(["id": id, "status": "error", "reason": "record needs dir and bundleId"])
                    }
                case "stop":
                    stopRecording(reason: "stop")
                    emit(["id": id, "status": "ok"])
                default:
                    emit(["id": id, "status": "error", "reason": "unknown command"])
                }
            }
        }
        // The app went away: leave finished files, not half-written ones.
        DispatchQueue.main.async {
            stopRecording(reason: "input-closed")
            exit(0)
        }
    }

    Timer.scheduledTimer(withTimeInterval: pollSeconds, repeats: true) { _ in pollOnce() }
    emit(["event": "ready", "supported": true])
    RunLoop.main.run()
} else {
    emit(["event": "ready", "supported": false])
    // Keep reading so the parent's writes never hit a closed pipe; exit on EOF.
    while readLine() != nil {}
}
