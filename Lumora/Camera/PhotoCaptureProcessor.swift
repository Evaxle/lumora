import AVFoundation
import CoreImage
import CoreLocation
import Foundation
import UIKit

struct PhotoJob {
    var effects: EffectSettings
    var format: PhotoFileFormat
    var jpegQuality: Double
    var keepOriginal: Bool
    var location: CLLocation?
    var isBracket: Bool
    var mergeHDR: Bool
    var portraitBlur: Double?
    var useAlbum: Bool
}

final class PhotoCaptureProcessor: NSObject, AVCapturePhotoCaptureDelegate {
    let uniqueID: Int64
    let job: PhotoJob
    var onWillCapture: (() -> Void)?
    var onFinished: ((PhotoCaptureProcessor, UIImage?, String?) -> Void)?

    private var processed: [Data] = []
    private var raw: Data?
    private var livePhotoURL: URL?
    private var failure: String?
    private let processingQueue: DispatchQueue

    init(uniqueID: Int64, job: PhotoJob, processingQueue: DispatchQueue) {
        self.uniqueID = uniqueID
        self.job = job
        self.processingQueue = processingQueue
        super.init()
    }

    func photoOutput(_ output: AVCapturePhotoOutput, willCapturePhotoFor resolvedSettings: AVCaptureResolvedPhotoSettings) {
        onWillCapture?()
    }

    func photoOutput(_ output: AVCapturePhotoOutput, didFinishProcessingPhoto photo: AVCapturePhoto, error: Error?) {
        if let error {
            failure = error.localizedDescription
            return
        }
        guard let data = photo.fileDataRepresentation() else {
            failure = "The photo could not be encoded."
            return
        }
        if photo.isRawPhoto {
            raw = data
        } else {
            processed.append(data)
        }
    }

    func photoOutput(_ output: AVCapturePhotoOutput, didFinishProcessingLivePhotoToMovieFileAt outputFileURL: URL, duration: CMTime, photoDisplayTime: CMTime, resolvedSettings: AVCaptureResolvedPhotoSettings, error: Error?) {
        if error == nil {
            livePhotoURL = outputFileURL
        }
    }

    func photoOutput(_ output: AVCapturePhotoOutput, didFinishCaptureFor resolvedSettings: AVCaptureResolvedPhotoSettings, error: Error?) {
        if let error, processed.isEmpty, raw == nil {
            finish(thumbnail: nil, message: error.localizedDescription)
            return
        }
        let processedCopy = processed
        let rawCopy = raw
        let live = livePhotoURL
        processingQueue.async { [weak self] in
            self?.process(processed: processedCopy, raw: rawCopy, live: live)
        }
    }

    private func finish(thumbnail: UIImage?, message: String?) {
        DispatchQueue.main.async {
            self.onFinished?(self, thumbnail, message)
        }
    }

    private func outputFormat() -> OutputImageFormat {
        switch job.format {
        case .jpeg: return .jpeg
        case .png: return .png
        case .tiff: return .tiff
        default: return .heif
        }
    }

    private func needsRender(_ data: Data) -> Bool {
        if !job.effects.isIdentity || job.portraitBlur != nil {
            return true
        }
        switch job.format {
        case .png, .tiff:
            return true
        default:
            return false
        }
    }

    private func render(_ data: Data, seed: CGFloat) -> (Data, String)? {
        guard let source = CIImage(data: data, options: [.applyOrientationProperty: true]) else { return nil }
        let properties = source.properties
        var image = source
        if let blur = job.portraitBlur, let blurred = ImagePipeline.shared.portraitBlur(image, amount: blur) {
            image = blurred
        }
        image = ImagePipeline.shared.process(image, effects: job.effects, seed: seed)
        let format = outputFormat()
        guard let encoded = ImagePipeline.shared.encode(image, format: format, quality: job.jpegQuality, properties: properties) else { return nil }
        return (encoded, format.uti)
    }

    private func process(processed: [Data], raw: Data?, live: URL?) {
        var thumbnail: UIImage?
        var lastMessage: String?
        let seed = CGFloat(uniqueID % 997)

        if job.isBracket && job.mergeHDR && processed.count >= 3 {
            let images = processed.compactMap { CIImage(data: $0, options: [.applyOrientationProperty: true]) }
            if images.count >= 3, let first = images.first, let last = images.last {
                let middle = images[images.count / 2]
                var merged = ImagePipeline.shared.mergeHDR(under: first, normal: middle, over: last)
                merged = ImagePipeline.shared.process(merged, effects: job.effects, seed: seed)
                if let encoded = ImagePipeline.shared.encode(merged, format: outputFormat(), quality: job.jpegQuality, properties: middle.properties) {
                    save(data: encoded, uti: outputFormat().uti, raw: nil, live: nil)
                    thumbnail = ImagePipeline.shared.thumbnail(from: encoded, maxPixel: 240)
                }
            }
            for data in processed {
                save(data: data, uti: nil, raw: nil, live: nil)
            }
            finish(thumbnail: thumbnail, message: "HDR merged from \(processed.count) frames")
            return
        }

        if processed.isEmpty, let raw {
            save(data: raw, uti: "com.adobe.raw-image", raw: nil, live: nil)
            thumbnail = ImagePipeline.shared.thumbnail(from: raw, maxPixel: 240)
            finish(thumbnail: thumbnail, message: failure)
            return
        }

        for (index, data) in processed.enumerated() {
            let pairedRaw = index == 0 ? raw : nil
            let pairedLive = index == 0 ? live : nil
            if needsRender(data), let result = render(data, seed: seed + CGFloat(index)) {
                let rendered = result.0
                save(data: rendered, uti: result.1, raw: pairedRaw, live: pairedLive)
                if job.keepOriginal {
                    save(data: data, uti: nil, raw: nil, live: nil)
                }
                thumbnail = ImagePipeline.shared.thumbnail(from: rendered, maxPixel: 240)
            } else {
                save(data: data, uti: nil, raw: pairedRaw, live: pairedLive)
                thumbnail = ImagePipeline.shared.thumbnail(from: data, maxPixel: 240)
            }
        }
        if failure != nil {
            lastMessage = failure
        }
        finish(thumbnail: thumbnail, message: lastMessage)
    }

    private func save(data: Data, uti: String?, raw: Data?, live: URL?) {
        MediaSaver.savePhoto(data: data, uti: uti, rawData: raw, livePhotoURL: live, location: job.location, useAlbum: job.useAlbum) { _, _ in }
    }
}
