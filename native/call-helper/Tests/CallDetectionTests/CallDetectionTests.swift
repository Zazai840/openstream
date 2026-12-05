import XCTest
@testable import CallDetection

// Intent: the captain's words "automatically detect calls" with the plan's
// rules - a call app holding the mic counts, a browser counts only when a
// window names a call, and a call ends only after the mic stays closed.
final class CallRulesTests: XCTestCase {
    func testNativeCallAppHoldingTheMicIsACall() {
        let app = CallRules.activeCallApp(micOpenBundleIds: ["us.zoom.xos"], titles: { _ in [] })
        XCTAssertEqual(app, "us.zoom.xos")
    }

    // A call window that leaves the Accessibility list (another desktop)
    // must not end a call whose app still holds the mic.
    func testOngoingBrowserCallSurvivesUnreadableTitles() {
        let still = CallRules.activeCallApp(
            micOpenBundleIds: ["com.google.Chrome.helper"], ongoing: "com.google.Chrome", titles: { _ in [] })
        XCTAssertEqual(still, "com.google.Chrome")
        let released = CallRules.activeCallApp(micOpenBundleIds: [], ongoing: "com.google.Chrome", titles: { _ in [] })
        XCTAssertNil(released)
    }

    func testBrowserNeedsACallNamedWindow() {
        let quiet = CallRules.activeCallApp(
            micOpenBundleIds: ["com.google.Chrome.helper"],
            titles: { _ in ["Voice memo recorder - dictate.example"] }
        )
        XCTAssertNil(quiet)
        let meet = CallRules.activeCallApp(
            micOpenBundleIds: ["com.google.Chrome.helper"],
            titles: { _ in ["Inbox", "Meet – abc-defg-hij"] }
        )
        XCTAssertEqual(meet, "com.google.Chrome")
    }

    func testTitlesAreOnlyReadForBrowsers() {
        var asked: [String] = []
        _ = CallRules.activeCallApp(micOpenBundleIds: ["us.zoom.xos", "com.apple.Safari"], titles: { asked.append($0); return [] })
        XCTAssertEqual(asked, [])
    }

    func testUnknownAppHoldingTheMicIsNotACall() {
        XCTAssertNil(CallRules.activeCallApp(micOpenBundleIds: ["com.openstream.app", "com.github.Electron"], titles: { _ in ["Zoom Meeting"] }))
    }

    func testHelperProcessResolvesToItsApp() {
        XCTAssertEqual(CallRules.baseBundleId("com.microsoft.teams2.helper"), "com.microsoft.teams2")
        XCTAssertNil(CallRules.baseBundleId("us.zoom.xosfake"))
        XCTAssertEqual(CallRules.baseBundleId("com.microsoft.teams2"), "com.microsoft.teams2")
    }
}

final class CallDetectorTests: XCTestCase {
    func testStartsOnceThenEndsAfterEnoughMisses() {
        var detector = CallDetector(endAfterMisses: 3)
        XCTAssertEqual(detector.tick(current: nil), nil)
        XCTAssertEqual(detector.tick(current: "us.zoom.xos"), .started(bundleId: "us.zoom.xos"))
        XCTAssertNil(detector.tick(current: "us.zoom.xos"))
        XCTAssertNil(detector.tick(current: nil))
        XCTAssertNil(detector.tick(current: nil))
        XCTAssertEqual(detector.tick(current: nil), .ended)
        XCTAssertNil(detector.activeBundleId)
    }

    func testABriefReleaseDoesNotEndTheCall() {
        var detector = CallDetector(endAfterMisses: 3)
        _ = detector.tick(current: "us.zoom.xos")
        XCTAssertNil(detector.tick(current: nil))
        XCTAssertNil(detector.tick(current: nil))
        XCTAssertNil(detector.tick(current: "us.zoom.xos"))
        XCTAssertNil(detector.tick(current: nil))
        XCTAssertNil(detector.tick(current: nil))
        XCTAssertEqual(detector.activeBundleId, "us.zoom.xos")
    }

    func testANewCallStartsAfterTheOldOneEnded() {
        var detector = CallDetector(endAfterMisses: 1)
        _ = detector.tick(current: "us.zoom.xos")
        XCTAssertEqual(detector.tick(current: nil), .ended)
        XCTAssertEqual(detector.tick(current: "com.apple.FaceTime"), .started(bundleId: "com.apple.FaceTime"))
    }
}
