// swift-tools-version:6.0
import PackageDescription

// The transcription model server (#204). Replaces the pinned whisper.cpp
// `whisper-server` binary: Parakeet TDT 0.6b v3 runs as CoreML on the Apple
// Neural Engine via FluidAudio, so there is no C++ build and no ggml weight
// to fetch - FluidAudio pulls the CoreML bundles from Hugging Face on first
// run. FluidAudio needs Swift 6 and macOS 14, which is why this package sits
// on a newer toolchain than the other two helpers.
let package = Package(
    name: "transcription-helper",
    platforms: [.macOS(.v14)],
    dependencies: [
        .package(url: "https://github.com/FluidInference/FluidAudio.git", exact: "0.15.6"),
    ],
    targets: [
        // The WAV decoding and silence padding, apart from FluidAudio so a
        // test can run without the model engine.
        .target(
            name: "AudioShaping",
            path: "Sources/AudioShaping"
        ),
        // Turn building for a two-track call, also apart from FluidAudio.
        .target(
            name: "CallTurns",
            path: "Sources/CallTurns"
        ),
        .executableTarget(
            name: "transcription-helper",
            dependencies: [
                "AudioShaping",
                "CallTurns",
                .product(name: "FluidAudio", package: "FluidAudio"),
            ],
            path: "Sources/transcription-helper"
        ),
        .testTarget(
            name: "AudioShapingTests",
            dependencies: ["AudioShaping"],
            path: "Tests/AudioShapingTests"
        ),
        .testTarget(
            name: "CallTurnsTests",
            dependencies: ["CallTurns"],
            path: "Tests/CallTurnsTests"
        ),
    ]
)
