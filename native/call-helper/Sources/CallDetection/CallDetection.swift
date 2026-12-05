import Foundation

// The rules for "is the user on a call". Pure: the executable gathers the
// facts (which processes have the mic open, what their windows are called)
// and this decides.

public enum CallRules {
    // Apps that exist to make calls: holding the mic is enough.
    public static let nativeCallApps: Set<String> = [
        "us.zoom.xos",
        "com.microsoft.teams2",
        "com.microsoft.teams",
        "com.apple.FaceTime",
        "com.tinyspeck.slackmacgap",
        "com.hnc.Discord",
        "com.skype.skype",
        "Cisco-Systems.Spark",
        "com.cisco.webexmeetingsapp",
        "com.webex.meetingmanager",
        "net.whatsapp.WhatsApp",
        "org.whispersystems.signal-desktop",
    ]

    // Apps that take the mic for many reasons (dictation sites, recorders):
    // a call only when a window names one.
    public static let browsers: Set<String> = [
        "com.google.Chrome",
        "com.google.Chrome.beta",
        "com.google.Chrome.canary",
        "com.apple.Safari",
        "com.apple.SafariTechnologyPreview",
        "org.mozilla.firefox",
        "com.microsoft.edgemac",
        "com.brave.Browser",
        "company.thebrowser.Browser",
        "com.vivaldi.Vivaldi",
        "com.operasoftware.Opera",
    ]

    // Lowercased fragments of a window title. Browser tab titles are the
    // active tab's, so a call in a background tab is not seen.
    static let callTitleFragments = [
        "meet - ", "meet – ", "meet.google.com",
        "zoom meeting", "zoom.us",
        "microsoft teams", "teams.microsoft.com",
        "webex", "whereby", "slack huddle", "huddle with",
        "facetime", "jitsi meet", "gotomeeting", "bluejeans",
    ]

    public static func titleNamesCall(_ title: String) -> Bool {
        let lowered = title.lowercased()
        return callTitleFragments.contains { lowered.contains($0) }
    }

    // A helper process of an app ("com.google.Chrome.helper.Renderer") is the
    // app itself for our purposes. Returns the app's own bundle id when it is
    // one we know, nil otherwise. Longest match wins so "com.microsoft.teams2"
    // is not read as "com.microsoft.teams".
    public static func baseBundleId(_ bundleId: String) -> String? {
        let known = nativeCallApps.union(browsers)
        return known
            .filter { bundleId == $0 || bundleId.hasPrefix($0 + ".") }
            .max { $0.count < $1.count }
    }

    // The call app currently on a call, or nil. `titles` is only asked for
    // browsers, because reading windows needs the Accessibility grant and is
    // slow.
    //
    // A call already underway (`ongoing`) lasts while its app holds the mic,
    // whatever the windows read: a browser window on another desktop or
    // behind a full-screen app is not in the Accessibility window list, and
    // its title vanishing is not the call ending.
    public static func activeCallApp(
        micOpenBundleIds: [String],
        ongoing: String? = nil,
        titles: (String) -> [String]
    ) -> String? {
        if let ongoing, micOpenBundleIds.contains(where: { baseBundleId($0) == ongoing }) { return ongoing }
        for raw in micOpenBundleIds {
            guard let base = baseBundleId(raw) else { continue }
            if nativeCallApps.contains(base) { return base }
            if titles(base).contains(where: titleNamesCall) { return base }
        }
        return nil
    }
}

public enum CallEvent: Equatable {
    case started(bundleId: String)
    case ended
}

// Turns a stream of "who is on a call right now" readings into started and
// ended events. A call ends only after `endAfterMisses` readings in a row
// without it, so a brief mic release (a mute that closes the stream, a
// reconnect) does not end it.
public struct CallDetector {
    public let endAfterMisses: Int
    private var active: String?
    private var misses = 0

    public init(endAfterMisses: Int) {
        self.endAfterMisses = endAfterMisses
    }

    public var activeBundleId: String? { active }

    public mutating func tick(current: String?) -> CallEvent? {
        if active == nil {
            guard let current else { return nil }
            self.active = current
            misses = 0
            return .started(bundleId: current)
        }
        if current != nil {
            misses = 0
            return nil
        }
        misses += 1
        guard misses >= endAfterMisses else { return nil }
        self.active = nil
        misses = 0
        return .ended
    }
}
