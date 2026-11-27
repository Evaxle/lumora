import AVFoundation
import CoreImage
import Foundation
import UIKit

enum VideoExportTarget: String, CaseIterable, Identifiable {
    case original
    case hd1080
    case uhd4K
    case uhd8K

    var id: String { rawValue }

    var title: String {
        switch self {
        case .original: return "Original size"
        case .hd1080: return "1080p"
        case .uhd4K: return "4K"
        case .uhd8K: return "8K"
        }
    }

    var shortSide: CGFloat? {
        switch self {
        case .original: return nil
        case .hd1080: return 1080
        case .uhd4K: return 2160
        case .uhd8K: return 4320
        }
    }
}

enum VideoToolError: Error, LocalizedError {
    case noVideoTrack
    case compositionFailed
    case exportFailed(String)

    var errorDescription: String? {
        switch self {
        case .noVideoTrack: return "This file has no video track."
        case .compositionFailed: return "Could not build the video composition."
        case .exportFailed(let message): return message
        }
    }
}

final class ExportBox {
    var session: AVAssetExportSession?
}

enum VideoTools {
    static func process(sourceURL: URL, effects: EffectSettings?, target: VideoExportTarget, speed: Double, enhance: Bool, box: ExportBox? = nil) async throws -> URL {
        let asset = AVURLAsset(url: sourceURL)
        let videoTracks = try await asset.loadTracks(withMediaType: .video)
        guard let videoTrack = videoTracks.first else { throw VideoToolError.noVideoTrack }
        let audioTracks = try await asset.loadTracks(withMediaType: .audio)
        let duration = try await asset.load(.duration)
        let naturalSize = try await videoTrack.load(.naturalSize)
        let transform = try await videoTrack.load(.preferredTransform)
        let frameRate = try await videoTrack.load(.nominalFrameRate)

        let composition = AVMutableComposition()
        guard let compositionVideo = composition.addMutableTrack(withMediaType: .video, preferredTrackID: kCMPersistentTrackID_Invalid) else {
            throw VideoToolError.compositionFailed
        }
        let range = CMTimeRange(start: .zero, duration: duration)
        try compositionVideo.insertTimeRange(range, of: videoTrack, at: .zero)
        compositionVideo.preferredTransform = transform
        if speed >= 0.5 && speed <= 2.0, let audio = audioTracks.first, let compositionAudio = composition.addMutableTrack(withMediaType: .audio, preferredTrackID: kCMPersistentTrackID_Invalid) {
            try compositionAudio.insertTimeRange(range, of: audio, at: .zero)
        }
        if abs(speed - 1) > 0.001 {
            composition.scaleTimeRange(range, toDuration: CMTimeMultiplyByFloat64(duration, multiplier: 1 / speed))
        }

        let upright = naturalSize.applying(transform)
        let sourceSize = CGSize(width: abs(upright.width), height: abs(upright.height))
        var outputSize = sourceSize
        if let shortSide = target.shortSide {
            let currentShort = min(sourceSize.width, sourceSize.height)
            let scale = shortSide / max(currentShort, 1)
            outputSize = CGSize(width: floor(sourceSize.width * scale / 2) * 2, height: floor(sourceSize.height * scale / 2) * 2)
        }
        let finalSize = outputSize
        let scaleFactor = finalSize.width / max(sourceSize.width, 1)
        let fx = effects

        let videoComposition: AVMutableVideoComposition = try await withCheckedThrowingContinuation { continuation in
            AVMutableVideoComposition.videoComposition(with: composition, applyingCIFiltersWithHandler: { request in
                var image = request.sourceImage
                let extent = image.extent
                image = image.transformed(by: CGAffineTransform(translationX: -extent.minX, y: -extent.minY))
                if abs(scaleFactor - 1) > 0.001 {
                    image = ImagePipeline.shared.upscale(image, factor: Double(scaleFactor), enhance: enhance)
                } else if enhance {
                    image = ImagePipeline.shared.adjust(image, with: PhotoAdjustments(sharpness: 0.3, clarity: 0.2))
                }
                if let fx {
                    let seconds = CMTimeGetSeconds(request.compositionTime)
                    image = ImagePipeline.shared.process(image, effects: fx, seed: CGFloat(seconds * 30))
                }
                image = image.cropped(to: CGRect(origin: .zero, size: finalSize))
                request.finish(with: image, context: nil)
            }, completionHandler: { result, error in
                if let result {
                    continuation.resume(returning: result)
                } else {
                    continuation.resume(throwing: error ?? VideoToolError.compositionFailed)
                }
            })
        }
        videoComposition.renderSize = finalSize
        if frameRate > 0 {
            videoComposition.frameDuration = CMTime(value: 1000, timescale: CMTimeScale(Double(frameRate) * 1000))
        }

        guard let session = AVAssetExportSession(asset: composition, presetName: AVAssetExportPresetHEVCHighestQuality) ?? AVAssetExportSession(asset: composition, presetName: AVAssetExportPresetHighestQuality) else {
            throw VideoToolError.exportFailed("Export is not available.")
        }
        let output = StorageInfo.temporaryURL(extension: "mov")
        session.outputURL = output
        session.outputFileType = .mov
        session.videoComposition = videoComposition
        session.shouldOptimizeForNetworkUse = true
        box?.session = session
        try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<Void, Error>) in
            session.exportAsynchronously {
                switch session.status {
                case .completed:
                    continuation.resume()
                default:
                    continuation.resume(throwing: session.error ?? VideoToolError.exportFailed("Export failed."))
                }
            }
        }
        return output
    }

    static func frame(from url: URL, at seconds: Double) async -> CGImage? {
        let generator = AVAssetImageGenerator(asset: AVURLAsset(url: url))
        generator.appliesPreferredTrackTransform = true
        generator.requestedTimeToleranceBefore = .zero
        generator.requestedTimeToleranceAfter = .zero
        let time = CMTime(seconds: seconds, preferredTimescale: 600)
        return await withCheckedContinuation { continuation in
            generator.generateCGImageAsynchronously(for: time) { image, _, _ in
                continuation.resume(returning: image)
            }
        }
    }
}
