import AVFoundation
import AudioToolbox
import CoreAudio
import Foundation

// Core Audio plumbing for the call helper. Everything here needs macOS 14.4
// (process objects' input state, process taps); main.swift checks once.

func eprint(_ message: String) {
    FileHandle.standardError.write((message + "\n").data(using: .utf8)!)
}

private func readProperty<T>(_ object: AudioObjectID, _ selector: AudioObjectPropertySelector, as type: T.Type, default value: T) -> T? {
    var address = AudioObjectPropertyAddress(mSelector: selector, mScope: kAudioObjectPropertyScopeGlobal, mElement: kAudioObjectPropertyElementMain)
    var result = value
    var size = UInt32(MemoryLayout<T>.size)
    let status = AudioObjectGetPropertyData(object, &address, 0, nil, &size, &result)
    return status == noErr ? result : nil
}

struct AudioProcess {
    let objectID: AudioObjectID
    let pid: pid_t
    let bundleId: String
    let isRunningInput: Bool
}

@available(macOS 14.4, *)
func audioProcesses() -> [AudioProcess] {
    var address = AudioObjectPropertyAddress(mSelector: kAudioHardwarePropertyProcessObjectList, mScope: kAudioObjectPropertyScopeGlobal, mElement: kAudioObjectPropertyElementMain)
    var size: UInt32 = 0
    guard AudioObjectGetPropertyDataSize(AudioObjectID(kAudioObjectSystemObject), &address, 0, nil, &size) == noErr, size > 0 else { return [] }
    var ids = [AudioObjectID](repeating: 0, count: Int(size) / MemoryLayout<AudioObjectID>.size)
    guard AudioObjectGetPropertyData(AudioObjectID(kAudioObjectSystemObject), &address, 0, nil, &size, &ids) == noErr else { return [] }

    return ids.compactMap { id in
        guard let pid = readProperty(id, kAudioProcessPropertyPID, as: pid_t.self, default: 0) else { return nil }
        var bundleAddress = AudioObjectPropertyAddress(mSelector: kAudioProcessPropertyBundleID, mScope: kAudioObjectPropertyScopeGlobal, mElement: kAudioObjectPropertyElementMain)
        var bundle: Unmanaged<CFString>?
        var bundleSize = UInt32(MemoryLayout<Unmanaged<CFString>?>.size)
        guard AudioObjectGetPropertyData(id, &bundleAddress, 0, nil, &bundleSize, &bundle) == noErr, let bundleId = bundle?.takeRetainedValue() as String?, !bundleId.isEmpty else { return nil }
        let input = readProperty(id, kAudioProcessPropertyIsRunningInput, as: UInt32.self, default: 0) ?? 0
        return AudioProcess(objectID: id, pid: pid, bundleId: bundleId, isRunningInput: input != 0)
    }
}

// MARK: - Writing 16 kHz mono files

// Both tracks are stored the way the transcription model wants them (16 kHz,
// mono, 16-bit), so a two-hour call is about 230 MB per track, not twice that.
final class TrackWriter {
    private let file: AVAudioFile
    private var converter: AVAudioConverter?
    private let queue: DispatchQueue
    private let target: AVAudioFormat
    private(set) var framesWritten: AVAudioFramePosition = 0

    init(url: URL, label: String) throws {
        let settings: [String: Any] = [
            AVFormatIDKey: kAudioFormatLinearPCM,
            AVSampleRateKey: 16_000,
            AVNumberOfChannelsKey: 1,
            AVLinearPCMBitDepthKey: 16,
            AVLinearPCMIsFloatKey: false,
            AVLinearPCMIsBigEndianKey: false,
        ]
        file = try AVAudioFile(forWriting: url, settings: settings, commonFormat: .pcmFormatFloat32, interleaved: false)
        target = file.processingFormat
        queue = DispatchQueue(label: "call-helper.writer.\(label)")
    }

    // Safe to call from a real-time audio thread: it only hands the buffer to
    // the writer's own queue.
    func append(_ buffer: AVAudioPCMBuffer) {
        queue.async { [self] in
            if converter == nil || converter!.inputFormat != buffer.format {
                converter = AVAudioConverter(from: buffer.format, to: target)
            }
            guard let converter else { return }
            let ratio = target.sampleRate / buffer.format.sampleRate
            let capacity = AVAudioFrameCount(Double(buffer.frameLength) * ratio) + 32
            guard let out = AVAudioPCMBuffer(pcmFormat: target, frameCapacity: capacity) else { return }
            var supplied = false
            var error: NSError?
            converter.convert(to: out, error: &error) { _, status in
                if supplied { status.pointee = .noDataNow; return nil }
                supplied = true
                status.pointee = .haveData
                return buffer
            }
            if error == nil, out.frameLength > 0 {
                do {
                    try file.write(from: out)
                    framesWritten += AVAudioFramePosition(out.frameLength)
                } catch {
                    eprint("call-helper: write failed: \(error)")
                }
            }
        }
    }

    // Blocks until everything handed to append() is on disk. The file is
    // finalized when this object is released.
    func drain() { queue.sync {} }

    var seconds: Double { Double(framesWritten) / target.sampleRate }
}

// MARK: - Mic with voice processing

final class MicRecorder {
    private let engine = AVAudioEngine()
    private let writer: TrackWriter

    init(url: URL) throws {
        writer = try TrackWriter(url: url, label: "mic")
    }

    func start() throws {
        let input = engine.inputNode
        // Voice processing is the echo cancellation: it subtracts what the
        // speakers play (the other side of the call) from the mic track.
        try input.setVoiceProcessingEnabled(true)
        if #available(macOS 14.0, *) {
            // By default it also turns every other app's sound down for the
            // whole call; the user must keep hearing the call at full level.
            input.voiceProcessingOtherAudioDuckingConfiguration = AVAudioVoiceProcessingOtherAudioDuckingConfiguration(
                enableAdvancedDucking: false,
                duckingLevel: .min
            )
        }
        let format = input.outputFormat(forBus: 0)
        input.installTap(onBus: 0, bufferSize: 4096, format: format) { [writer] buffer, _ in
            writer.append(buffer)
        }
        try engine.start()
    }

    func stop() -> Double {
        engine.inputNode.removeTap(onBus: 0)
        engine.stop()
        writer.drain()
        return writer.seconds
    }
}

// MARK: - Process tap of the call app

@available(macOS 14.4, *)
final class AppTapRecorder {
    private let writer: TrackWriter
    private var tapID = AudioObjectID(kAudioObjectUnknown)
    private var aggregateID = AudioObjectID(kAudioObjectUnknown)
    private var procID: AudioDeviceIOProcID?
    private let ioQueue = DispatchQueue(label: "call-helper.tap.io")

    struct Failure: Error, CustomStringConvertible {
        let description: String
    }

    init(url: URL) throws {
        writer = try TrackWriter(url: url, label: "app")
    }

    func start(processObjectIDs: [AudioObjectID]) throws {
        guard !processObjectIDs.isEmpty else { throw Failure(description: "the call app has no audio process yet") }
        let description = CATapDescription(stereoMixdownOfProcesses: processObjectIDs)
        description.uuid = UUID()
        // Capture without muting: the user still hears the call.
        description.muteBehavior = .unmuted
        description.name = "OpenStream call"
        var status = AudioHardwareCreateProcessTap(description, &tapID)
        guard status == noErr else { throw Failure(description: "process tap refused (status \(status)); System Audio Recording is probably not allowed") }

        guard let outputUID = defaultOutputUID() else { cleanup(); throw Failure(description: "no output device") }
        let aggregate: [String: Any] = [
            kAudioAggregateDeviceNameKey: "OpenStream call",
            kAudioAggregateDeviceUIDKey: UUID().uuidString,
            kAudioAggregateDeviceMainSubDeviceKey: outputUID,
            kAudioAggregateDeviceIsPrivateKey: true,
            kAudioAggregateDeviceIsStackedKey: false,
            kAudioAggregateDeviceTapAutoStartKey: true,
            kAudioAggregateDeviceSubDeviceListKey: [[kAudioSubDeviceUIDKey: outputUID]],
            kAudioAggregateDeviceTapListKey: [[
                kAudioSubTapDriftCompensationKey: true,
                kAudioSubTapUIDKey: description.uuid.uuidString,
            ]],
        ]
        status = AudioHardwareCreateAggregateDevice(aggregate as CFDictionary, &aggregateID)
        guard status == noErr else { cleanup(); throw Failure(description: "aggregate device failed (status \(status))") }

        var format = AudioStreamBasicDescription()
        var address = AudioObjectPropertyAddress(mSelector: kAudioTapPropertyFormat, mScope: kAudioObjectPropertyScopeGlobal, mElement: kAudioObjectPropertyElementMain)
        var size = UInt32(MemoryLayout<AudioStreamBasicDescription>.size)
        status = AudioObjectGetPropertyData(tapID, &address, 0, nil, &size, &format)
        guard status == noErr, let avFormat = AVAudioFormat(streamDescription: &format) else { cleanup(); throw Failure(description: "tap format unreadable") }

        status = AudioDeviceCreateIOProcIDWithBlock(&procID, aggregateID, ioQueue) { [writer] _, input, _, _, _ in
            // The buffer list points at memory that is reused after this
            // block returns, so the samples are copied before queueing.
            guard let source = AVAudioPCMBuffer(pcmFormat: avFormat, bufferListNoCopy: input, deallocator: nil),
                  let copy = AVAudioPCMBuffer(pcmFormat: avFormat, frameCapacity: source.frameLength) else { return }
            copy.frameLength = source.frameLength
            let sourceBuffers = UnsafeMutableAudioBufferListPointer(UnsafeMutablePointer(mutating: source.audioBufferList))
            let copyBuffers = UnsafeMutableAudioBufferListPointer(copy.mutableAudioBufferList)
            for index in 0..<min(sourceBuffers.count, copyBuffers.count) {
                if let from = sourceBuffers[index].mData, let to = copyBuffers[index].mData {
                    memcpy(to, from, Int(min(sourceBuffers[index].mDataByteSize, copyBuffers[index].mDataByteSize)))
                }
            }
            writer.append(copy)
        }
        guard status == noErr, let procID else { cleanup(); throw Failure(description: "io proc failed (status \(status))") }
        status = AudioDeviceStart(aggregateID, procID)
        guard status == noErr else { cleanup(); throw Failure(description: "device start failed (status \(status))") }
    }

    func stop() -> Double {
        cleanup()
        writer.drain()
        return writer.seconds
    }

    private func cleanup() {
        if let procID {
            AudioDeviceStop(aggregateID, procID)
            AudioDeviceDestroyIOProcID(aggregateID, procID)
            self.procID = nil
        }
        if aggregateID != kAudioObjectUnknown {
            AudioHardwareDestroyAggregateDevice(aggregateID)
            aggregateID = AudioObjectID(kAudioObjectUnknown)
        }
        if tapID != kAudioObjectUnknown {
            AudioHardwareDestroyProcessTap(tapID)
            tapID = AudioObjectID(kAudioObjectUnknown)
        }
    }

    private func defaultOutputUID() -> String? {
        guard let device = readProperty(AudioObjectID(kAudioObjectSystemObject), kAudioHardwarePropertyDefaultSystemOutputDevice, as: AudioObjectID.self, default: 0) else { return nil }
        var address = AudioObjectPropertyAddress(mSelector: kAudioDevicePropertyDeviceUID, mScope: kAudioObjectPropertyScopeGlobal, mElement: kAudioObjectPropertyElementMain)
        var uid: Unmanaged<CFString>?
        var size = UInt32(MemoryLayout<Unmanaged<CFString>?>.size)
        guard AudioObjectGetPropertyData(device, &address, 0, nil, &size, &uid) == noErr else { return nil }
        return uid?.takeRetainedValue() as String?
    }
}
