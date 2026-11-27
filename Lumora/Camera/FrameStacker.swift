import CoreImage
import CoreImage.CIFilterBuiltins
import CoreVideo
import Foundation
import QuartzCore
import Vision

final class FrameStacker {
    let style: StackStyle
    let targetFrames: Int
    let targetDuration: Double?
    private(set) var framesAdded = 0
    private var startTime: Double?
    private var accumulator: CVPixelBuffer?
    private var scratch: CVPixelBuffer?
    private var referenceSmall: CIImage?
    private var extent: CGRect = .zero
    private let context = ImagePipeline.shared.context
    private let workingSpace = CGColorSpace(name: CGColorSpace.extendedLinearSRGB) ?? CGColorSpaceCreateDeviceRGB()
    private let registrationScale: CGFloat = 0.25
    var orientation: CGImagePropertyOrientation = .right
    var mirrored = false

    init(style: StackStyle, frames: Int, duration: Double?) {
        self.style = style
        self.targetFrames = max(frames, 1)
        self.targetDuration = duration
    }

    var progress: Double {
        if let targetDuration, let startTime {
            let elapsed = CACurrentMediaTime() - startTime
            return min(elapsed / max(targetDuration, 0.01), 1)
        }
        return min(Double(framesAdded) / Double(targetFrames), 1)
    }

    var isComplete: Bool {
        if let targetDuration, let startTime {
            return CACurrentMediaTime() - startTime >= targetDuration && framesAdded > 0
        }
        return framesAdded >= targetFrames
    }

    private func makeBuffer(width: Int, height: Int) -> CVPixelBuffer? {
        let attributes: [String: Any] = [
            kCVPixelBufferIOSurfacePropertiesKey as String: [String: Any](),
            kCVPixelBufferMetalCompatibilityKey as String: true
        ]
        var buffer: CVPixelBuffer?
        CVPixelBufferCreate(kCFAllocatorDefault, width, height, kCVPixelFormatType_64RGBAHalf, attributes as CFDictionary, &buffer)
        return buffer
    }

    func add(_ pixelBuffer: CVPixelBuffer) {
        if startTime == nil {
            startTime = CACurrentMediaTime()
        }
        var frame = CIImage(cvPixelBuffer: pixelBuffer)
        if accumulator == nil {
            let width = CVPixelBufferGetWidth(pixelBuffer)
            let height = CVPixelBufferGetHeight(pixelBuffer)
            accumulator = makeBuffer(width: width, height: height)
            scratch = makeBuffer(width: width, height: height)
            extent = CGRect(x: 0, y: 0, width: width, height: height)
        }
        guard let accumulator, let scratch else { return }
        if style == .alignedNight {
            frame = align(frame)
        }
        if framesAdded == 0 {
            context.render(frame, to: accumulator, bounds: extent, colorSpace: workingSpace)
            framesAdded = 1
            return
        }
        let current = CIImage(cvPixelBuffer: accumulator, options: [.colorSpace: workingSpace])
        let blended: CIImage
        switch style {
        case .lightTrails:
            let lighten = CIFilter.lightenBlendMode()
            lighten.inputImage = frame
            lighten.backgroundImage = current
            blended = lighten.outputImage ?? current
        case .motionBlur, .alignedNight:
            let weight = CGFloat(1.0 / Double(framesAdded + 1))
            let newPart = scaled(frame, by: weight)
            let oldPart = scaled(current, by: 1 - weight)
            let add = CIFilter.additionCompositing()
            add.inputImage = newPart
            add.backgroundImage = oldPart
            blended = add.outputImage ?? current
        }
        context.render(blended.cropped(to: extent), to: scratch, bounds: extent, colorSpace: workingSpace)
        self.accumulator = scratch
        self.scratch = accumulator
        framesAdded += 1
    }

    private func scaled(_ image: CIImage, by factor: CGFloat) -> CIImage {
        let matrix = CIFilter.colorMatrix()
        matrix.inputImage = image
        matrix.rVector = CIVector(x: factor, y: 0, z: 0, w: 0)
        matrix.gVector = CIVector(x: 0, y: factor, z: 0, w: 0)
        matrix.bVector = CIVector(x: 0, y: 0, z: factor, w: 0)
        matrix.aVector = CIVector(x: 0, y: 0, z: 0, w: factor)
        matrix.biasVector = CIVector(x: 0, y: 0, z: 0, w: 0)
        return matrix.outputImage ?? image
    }

    private func align(_ frame: CIImage) -> CIImage {
        let small = frame.transformed(by: CGAffineTransform(scaleX: registrationScale, y: registrationScale))
        guard let referenceSmall else {
            if let detached = context.createCGImage(small, from: small.extent) {
                self.referenceSmall = CIImage(cgImage: detached)
            }
            return frame
        }
        let request = VNTranslationalImageRegistrationRequest(targetedCIImage: small, options: [:], completionHandler: nil)
        let handler = VNImageRequestHandler(ciImage: referenceSmall, options: [:])
        do {
            try handler.perform([request])
        } catch {
            return frame
        }
        guard let observation = request.results?.first else { return frame }
        let t = observation.alignmentTransform
        let dx = t.tx / registrationScale
        let dy = t.ty / registrationScale
        if abs(dx) > extent.width * 0.15 || abs(dy) > extent.height * 0.15 {
            return frame
        }
        return frame.transformed(by: CGAffineTransform(translationX: dx, y: dy)).clampedToExtent().cropped(to: extent)
    }

    func result() -> CIImage? {
        guard let accumulator, framesAdded > 0 else { return nil }
        let image = CIImage(cvPixelBuffer: accumulator, options: [.colorSpace: workingSpace])
        let filter = CIFilter.colorClamp()
        filter.inputImage = image
        filter.minComponents = CIVector(x: 0, y: 0, z: 0, w: 1)
        filter.maxComponents = CIVector(x: 1, y: 1, z: 1, w: 1)
        var output = filter.outputImage ?? image
        if style == .alignedNight {
            let denoise = CIFilter.noiseReduction()
            denoise.inputImage = output
            denoise.noiseLevel = 0.01
            denoise.sharpness = 0.6
            output = denoise.outputImage ?? output
        }
        guard let rendered = context.createCGImage(output, from: extent, format: .RGBAh, colorSpace: CGColorSpace(name: CGColorSpace.displayP3)) else {
            return nil
        }
        var final = CIImage(cgImage: rendered).oriented(orientation)
        if mirrored {
            final = ImagePipeline.shared.mirrored(final)
        }
        let e = final.extent
        return final.transformed(by: CGAffineTransform(translationX: -e.minX, y: -e.minY))
    }
}
