// swift-tools-version:5.9
import PackageDescription

let package = Package(
    name: "call-helper",
    // Older systems still launch the binary; every Core Audio call that
    // needs macOS 14.4 sits behind #available (see main.swift).
    platforms: [.macOS(.v11)],
    targets: [
        .target(
            name: "CallDetection",
            path: "Sources/CallDetection"
        ),
        .executableTarget(
            name: "call-helper",
            dependencies: ["CallDetection"],
            path: "Sources/call-helper"
        ),
        .testTarget(
            name: "CallDetectionTests",
            dependencies: ["CallDetection"],
            path: "Tests/CallDetectionTests"
        ),
    ]
)
