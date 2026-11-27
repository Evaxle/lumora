import AVFoundation
import CoreImage
import CoreLocation
import Foundation

struct RecorderConfiguration {
    var url: URL
    var codec: VideoCodecChoice
    var bitrateMultiplier: Double
    var captureFPS: Double
    var outputWidth: Int
    var outputHeight: Int
    var processing: Bool
    var transform: CGAffineTransform
    var conformFactor: Double
    var timelapseInterval: Double?
    var playbackFPS: Double
    var audioEnabled: Bool
    var audioCodec: AudioCodecChoice
    var recommendedVideoSettings: [String: Any]?
    var recommendedAudioSettings: [String: Any]?
    var colorProfile: ColorProfile
    var location: CLLocation?
}

enum RecorderError: Error, LocalizedError {
    case cannotCreateWriter
    case noFrames
    case writerFailed(String)

    var errorDescription: String? {
        switch self {
        case .cannotCreateWriter: return "Could not start the recorder."
        case .noFrames: return "No frames were recorded."
        case .writerFailed(let message): return message
        }
    }
}

final class MovieRecorder {
    enum State {
        case waiting
        case recording
        case finishing
        case finished
        case failed
    }

    let config: RecorderConfiguration
    var processor: ((CVPixelBuffer, CMTime) -> CIImage?)?

    private let writer: AVAssetWriter
    private let videoInput: AVAssetWriterInput
    private let adaptor: AVAssetWriterInputPixelBufferAdaptor
    private var audioInput: AVAssetWriterInput?
    private let lock = NSLock()
    private(set) var state: State = .waiting
    private var sessionStart: CMTime = .invalid
    private var lastOutputTime: CMTime = .invalid
    private var lastCaptureTime: CMTime = .invalid
    private var lastAcceptedCapture: CMTime = .invalid
    private var pauseOffset: CMTime = .zero
    private var pauseStart: CMTime = .invalid
    private var paused = false
    private var resumeRequested = false
    private var frameCount: Int64 = 0
    private(set) var droppedFrames = 0
    private let outputColorSpace: CGColorSpace

    var recordedFrames: Int64 {
        lock.lock()
        defer { lock.unlock() }
        return frameCount
    }

    init(config: RecorderConfiguration) throws {
        self.config = config
        guard let writer = try? AVAssetWriter(outputURL: config.url, fileType: .mov) else {
            throw RecorderError.cannotCreateWriter
        }
        self.writer = writer
        writer.shouldOptimizeForNetworkUse = false
        writer.movieFragmentInterval = CMTime(seconds: 2, preferredTimescale: 600)
        writer.metadata = MovieRecorder.metadataItems(location: config.location)

        if config.colorProfile == .displayP3 {
            outputColorSpace = CGColorSpace(name: CGColorSpace.displayP3) ?? CGColorSpaceCreateDeviceRGB()
        } else {
            outputColorSpace = CGColorSpace(name: CGColorSpace.itur_709) ?? CGColorSpaceCreateDeviceRGB()
        }

        let encodeFPS = config.timelapseInterval != nil || config.conformFactor != 1 ? config.playbackFPS : config.captureFPS
        let settings = MovieRecorder.videoSettings(config: config, encodeFPS: encodeFPS, writer: writer)
        let input = AVAssetWriterInput(mediaType: .video, outputSettings: settings)
        input.expectsMediaDataInRealTime = true
        if !config.processing {
            input.transform = config.transform
        }
        guard writer.canAdd(input) else {
            throw RecorderError.cannotCreateWriter
        }
        writer.add(input)
        videoInput = input

        var attributes: [String: Any]? = nil
        if config.processing {
            attributes = [
                kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA,
                kCVPixelBufferWidthKey as String: config.outputWidth,
                kCVPixelBufferHeightKey as String: config.outputHeight,
                kCVPixelBufferIOSurfacePropertiesKey as String: [String: Any](),
                kCVPixelBufferMetalCompatibilityKey as String: true
            ]
        }
        adaptor = AVAssetWriterInputPixelBufferAdaptor(assetWriterInput: input, sourcePixelBufferAttributes: attributes)

        if config.audioEnabled && config.timelapseInterval == nil && config.conformFactor == 1 {
            if let audioSettings = MovieRecorder.audioSettings(config: config, writer: writer) {
                let audio = AVAssetWriterInput(mediaType: .audio, outputSettings: audioSettings)
                audio.expectsMediaDataInRealTime = true
                if writer.canAdd(audio) {
                    writer.add(audio)
                    audioInput = audio
                }
            }
        }
    }

    static func metadataItems(location: CLLocation?) -> [AVMetadataItem] {
        var items: [AVMetadataItem] = []
        let software = AVMutableMetadataItem()
        software.identifier = .quickTimeMetadataSoftware
        software.value = "Lumora" as NSString
        software.dataType = kCMMetadataBaseDataType_UTF8 as String
        items.append(software)
        let created = AVMutableMetadataItem()
        created.identifier = .quickTimeMetadataCreationDate
        created.value = ISO8601DateFormatter().string(from: Date()) as NSString
        created.dataType = kCMMetadataBaseDataType_UTF8 as String
        items.append(created)
        if let location {
            let item = AVMutableMetadataItem()
            item.identifier = .quickTimeMetadataLocationISO6709
            let text = String(format: "%+08.4f%+09.4f%+08.3f/", location.coordinate.latitude, location.coordinate.longitude, location.altitude)
            item.value = text as NSString
            item.dataType = kCMMetadataBaseDataType_UTF8 as String
            items.append(item)
        }
        return items
    }

    static func targetBitrate(width: Int, height: Int, fps: Double, codec: VideoCodecChoice, multiplier: Double) -> Int {
        let effectiveFPS = fps <= 60 ? fps : 60 + (fps - 60) * 0.5
        let raw = Double(width * height) * effectiveFPS * codec.bitsPerPixel * multiplier
        return Int(min(max(raw, 2_000_000), 800_000_000))
    }

    static func videoSettings(config: RecorderConfiguration, encodeFPS: Double, writer: AVAssetWriter) -> [String: Any] {
        let codec = config.codec
        var settings: [String: Any]
        if config.processing || config.recommendedVideoSettings == nil {
            settings = [
                AVVideoCodecKey: codec.codecType,
                AVVideoWidthKey: config.outputWidth,
                AVVideoHeightKey: config.outputHeight
            ]
            if !codec.isProRes {
                let bitrate = targetBitrate(width: config.outputWidth, height: config.outputHeight, fps: encodeFPS, codec: codec, multiplier: config.bitrateMultiplier)
                settings[AVVideoCompressionPropertiesKey] = [
                    AVVideoAverageBitRateKey: bitrate,
                    AVVideoExpectedSourceFrameRateKey: Int(encodeFPS.rounded()),
                    AVVideoMaxKeyFrameIntervalKey: max(Int(encodeFPS.rounded()), 1),
                    AVVideoAllowFrameReorderingKey: true
                ]
            }
            let primaries = config.colorProfile == .displayP3 ? AVVideoColorPrimaries_P3_D65 : AVVideoColorPrimaries_ITU_R_709_2
            settings[AVVideoColorPropertiesKey] = [
                AVVideoColorPrimariesKey: primaries,
                AVVideoTransferFunctionKey: AVVideoTransferFunction_ITU_R_709_2,
                AVVideoYCbCrMatrixKey: AVVideoYCbCrMatrix_ITU_R_709_2
            ]
        } else {
            settings = config.recommendedVideoSettings ?? [:]
            if !codec.isProRes {
                var compression = (settings[AVVideoCompressionPropertiesKey] as? [String: Any]) ?? [:]
                let width = (settings[AVVideoWidthKey] as? Int) ?? config.outputWidth
                let height = (settings[AVVideoHeightKey] as? Int) ?? config.outputHeight
                compression[AVVideoAverageBitRateKey] = targetBitrate(width: width, height: height, fps: encodeFPS, codec: codec, multiplier: config.bitrateMultiplier)
                compression[AVVideoExpectedSourceFrameRateKey] = Int(encodeFPS.rounded())
                settings[AVVideoCompressionPropertiesKey] = compression
            }
        }
        if writer.canApply(outputSettings: settings, forMediaType: .video) {
            return settings
        }
        if let recommended = config.recommendedVideoSettings, !config.processing, writer.canApply(outputSettings: recommended, forMediaType: .video) {
            return recommended
        }
        let minimal: [String: Any] = [
            AVVideoCodecKey: codec.isProRes ? AVVideoCodecType.proRes422 : codec.codecType,
            AVVideoWidthKey: config.outputWidth,
            AVVideoHeightKey: config.outputHeight
        ]
        if writer.canApply(outputSettings: minimal, forMediaType: .video) {
            return minimal
        }
        return [
            AVVideoCodecKey: AVVideoCodecType.hevc,
            AVVideoWidthKey: config.outputWidth,
            AVVideoHeightKey: config.outputHeight
        ]
    }

    static func audioSettings(config: RecorderConfiguration, writer: AVAssetWriter) -> [String: Any]? {
        let recommended = config.recommendedAudioSettings ?? [:]
        let sampleRate = (recommended[AVSampleRateKey] as? Double) ?? (recommended[AVSampleRateKey] as? NSNumber)?.doubleValue ?? 48_000
        let sourceChannels = (recommended[AVNumberOfChannelsKey] as? Int) ?? (recommended[AVNumberOfChannelsKey] as? NSNumber)?.intValue ?? 1
        let channels = min(max(sourceChannels, 1), 2)
        var settings: [String: Any]
        if config.audioCodec.isPCM {
            settings = [
                AVFormatIDKey: kAudioFormatLinearPCM,
                AVSampleRateKey: sampleRate,
                AVNumberOfChannelsKey: channels,
                AVLinearPCMBitDepthKey: config.audioCodec == .pcm24 ? 24 : 16,
                AVLinearPCMIsFloatKey: false,
                AVLinearPCMIsBigEndianKey: false,
                AVLinearPCMIsNonInterleaved: false
            ]
        } else {
            settings = [
                AVFormatIDKey: kAudioFormatMPEG4AAC,
                AVSampleRateKey: sampleRate,
                AVNumberOfChannelsKey: channels,
                AVEncoderBitRateKey: min(config.audioCodec.bitrate, channels == 1 ? 192_000 : 320_000)
            ]
        }
        if writer.canApply(outputSettings: settings, forMediaType: .audio) {
            return settings
        }
        if !recommended.isEmpty, writer.canApply(outputSettings: recommended, forMediaType: .audio) {
            return recommended
        }
        let fallback: [String: Any] = [
            AVFormatIDKey: kAudioFormatMPEG4AAC,
            AVSampleRateKey: 44_100,
            AVNumberOfChannelsKey: 1,
            AVEncoderBitRateKey: 128_000
        ]
        return writer.canApply(outputSettings: fallback, forMediaType: .audio) ? fallback : nil
    }

    func appendVideo(_ sampleBuffer: CMSampleBuffer) {
        guard let pixelBuffer = sampleBuffer.imageBuffer else { return }
        let pts = sampleBuffer.presentationTimeStamp
        lock.lock()
        defer { lock.unlock() }
        if state == .waiting {
            guard writer.startWriting() else {
                state = .failed
                return
            }
            writer.startSession(atSourceTime: pts)
            sessionStart = pts
            state = .recording
        }
        guard state == .recording else { return }
        if paused {
            if resumeRequested {
                if pauseStart.isValid {
                    let gap = CMTimeSubtract(pts, pauseStart)
                    let frame = CMTime(seconds: 1 / max(config.captureFPS, 1), preferredTimescale: 600_000)
                    pauseOffset = CMTimeAdd(pauseOffset, CMTimeSubtract(gap, frame))
                }
                paused = false
                resumeRequested = false
            } else {
                if !pauseStart.isValid {
                    pauseStart = lastCaptureTime.isValid ? lastCaptureTime : pts
                }
                return
            }
        }
        var outputTime: CMTime
        if let interval = config.timelapseInterval {
            if lastAcceptedCapture.isValid && CMTimeGetSeconds(CMTimeSubtract(pts, lastAcceptedCapture)) < interval - 0.0005 {
                return
            }
            lastAcceptedCapture = pts
            let step = CMTime(value: 1000, timescale: CMTimeScale(max(config.playbackFPS, 1) * 1000))
            outputTime = CMTimeAdd(sessionStart, CMTimeMultiply(step, multiplier: Int32(truncatingIfNeeded: frameCount)))
        } else if config.conformFactor != 1 {
            let relative = CMTimeSubtract(CMTimeSubtract(pts, sessionStart), pauseOffset)
            outputTime = CMTimeAdd(sessionStart, CMTimeMultiplyByFloat64(relative, multiplier: config.conformFactor))
        } else {
            outputTime = CMTimeSubtract(pts, pauseOffset)
        }
        if lastOutputTime.isValid && CMTimeCompare(outputTime, lastOutputTime) <= 0 {
            return
        }
        guard videoInput.isReadyForMoreMediaData else {
            droppedFrames += 1
            return
        }
        var appended = false
        if config.processing {
            if let pool = adaptor.pixelBufferPool, let image = processor?(pixelBuffer, pts) {
                var output: CVPixelBuffer?
                CVPixelBufferPoolCreatePixelBuffer(kCFAllocatorDefault, pool, &output)
                if let output {
                    let bounds = CGRect(x: 0, y: 0, width: config.outputWidth, height: config.outputHeight)
                    ImagePipeline.shared.context.render(image, to: output, bounds: bounds, colorSpace: outputColorSpace)
                    appended = adaptor.append(output, withPresentationTime: outputTime)
                }
            }
        } else {
            appended = adaptor.append(pixelBuffer, withPresentationTime: outputTime)
        }
        if appended {
            frameCount += 1
            lastOutputTime = outputTime
            lastCaptureTime = pts
        } else {
            droppedFrames += 1
            if writer.status == .failed {
                state = .failed
            }
        }
    }

    func appendAudio(_ sampleBuffer: CMSampleBuffer) {
        lock.lock()
        defer { lock.unlock() }
        guard state == .recording, !paused, let audioInput else { return }
        let pts = sampleBuffer.presentationTimeStamp
        guard sessionStart.isValid, CMTimeCompare(pts, sessionStart) >= 0 else { return }
        guard audioInput.isReadyForMoreMediaData else { return }
        if CMTimeCompare(pauseOffset, .zero) > 0 {
            guard let timings = try? sampleBuffer.sampleTimingInfos() else { return }
            let adjusted = timings.map { timing -> CMSampleTimingInfo in
                var copy = timing
                copy.presentationTimeStamp = CMTimeSubtract(timing.presentationTimeStamp, pauseOffset)
                if timing.decodeTimeStamp.isValid {
                    copy.decodeTimeStamp = CMTimeSubtract(timing.decodeTimeStamp, pauseOffset)
                }
                return copy
            }
            guard let retimed = try? CMSampleBuffer(copying: sampleBuffer, withNewTiming: adjusted) else { return }
            audioInput.append(retimed)
        } else {
            audioInput.append(sampleBuffer)
        }
    }

    func pause() {
        lock.lock()
        paused = true
        resumeRequested = false
        pauseStart = .invalid
        lock.unlock()
    }

    func resume() {
        lock.lock()
        if paused {
            resumeRequested = true
        }
        lock.unlock()
    }

    var isPaused: Bool {
        lock.lock()
        defer { lock.unlock() }
        return paused
    }

    func finish(completion: @escaping (Result<URL, Error>) -> Void) {
        lock.lock()
        let currentState = state
        state = .finishing
        lock.unlock()
        guard currentState == .recording, frameCount > 0 else {
            if writer.status == .writing {
                writer.cancelWriting()
            }
            try? FileManager.default.removeItem(at: config.url)
            completion(.failure(RecorderError.noFrames))
            return
        }
        videoInput.markAsFinished()
        audioInput?.markAsFinished()
        if lastOutputTime.isValid {
            let frame = CMTime(seconds: 1 / max(config.timelapseInterval != nil || config.conformFactor != 1 ? config.playbackFPS : config.captureFPS, 1), preferredTimescale: 600_000)
            writer.endSession(atSourceTime: CMTimeAdd(lastOutputTime, frame))
        }
        let url = config.url
        writer.finishWriting { [weak self] in
            guard let self else { return }
            self.lock.lock()
            self.state = .finished
            self.lock.unlock()
            if self.writer.status == .completed {
                completion(.success(url))
            } else {
                completion(.failure(self.writer.error ?? RecorderError.writerFailed("Recording failed.")))
            }
        }
    }
}
