import CoreGraphics
import CoreImage
import CoreImage.CIFilterBuiltins
import CoreText
import Foundation
import ImageIO
import Metal
import UIKit
import Vision

struct DateStampConfig: Equatable {
    var color: DateStampColor
    var format: DateStampFormat
    var date: Date
}

struct EffectSettings {
    var look: FilmLook = .natural
    var lookStrength: Double = 1
    var logInput: Bool = false
    var grain: Double = 0
    var grainSize: Double = 1.6
    var halation: Double = 0
    var bloom: Double = 0
    var vignette: Double = 0
    var dateStamp: DateStampConfig? = nil
    var cropAspect: AspectRatioChoice? = nil
    var letterboxAspect: AspectRatioChoice? = nil
    var anamorphic: Double = 1
    var mirror: Bool = false

    var isIdentity: Bool {
        if hasColorWork { return false }
        if dateStamp != nil { return false }
        if cropAspect != nil { return false }
        if letterboxAspect != nil { return false }
        if abs(anamorphic - 1) >= 0.001 { return false }
        return !mirror
    }

    var hasColorWork: Bool {
        if !look.isNone { return true }
        if logInput { return true }
        let texture: [Double] = [grain, halation, bloom, vignette]
        return texture.contains { $0 > 0.001 }
    }
}

struct PhotoAdjustments: Equatable {
    var exposure: Double = 0
    var contrast: Double = 0
    var saturation: Double = 0
    var warmth: Double = 0
    var tint: Double = 0
    var highlights: Double = 0
    var shadows: Double = 0
    var sharpness: Double = 0
    var clarity: Double = 0
    var noiseReduction: Double = 0
    var straighten: Double = 0

    var isIdentity: Bool { self == PhotoAdjustments() }
}

enum OutputImageFormat: String, CaseIterable, Identifiable {
    case heif
    case jpeg
    case png
    case tiff

    var id: String { rawValue }

    var fileExtension: String {
        switch self {
        case .heif: return "heic"
        case .jpeg: return "jpg"
        case .png: return "png"
        case .tiff: return "tiff"
        }
    }

    var uti: String {
        switch self {
        case .heif: return "public.heic"
        case .jpeg: return "public.jpeg"
        case .png: return "public.png"
        case .tiff: return "public.tiff"
        }
    }
}

final class ImagePipeline {
    static let shared = ImagePipeline()

    let device: MTLDevice?
    let context: CIContext
    let photoContext: CIContext
    let sRGB: CGColorSpace
    let displayP3: CGColorSpace
    let linearSRGB: CGColorSpace

    private var stampCache: [String: CIImage] = [:]
    private var stampFormatters: [String: DateFormatter] = [:]
    private let stampLock = NSLock()

    private init() {
        sRGB = CGColorSpace(name: CGColorSpace.sRGB) ?? CGColorSpaceCreateDeviceRGB()
        displayP3 = CGColorSpace(name: CGColorSpace.displayP3) ?? CGColorSpaceCreateDeviceRGB()
        linearSRGB = CGColorSpace(name: CGColorSpace.linearSRGB) ?? CGColorSpaceCreateDeviceRGB()
        device = MTLCreateSystemDefaultDevice()
        if let device {
            context = CIContext(mtlDevice: device, options: [.cacheIntermediates: false, .name: "lumora.realtime"])
            photoContext = CIContext(mtlDevice: device, options: [.workingFormat: CIFormat.RGBAh, .cacheIntermediates: false, .name: "lumora.photo"])
        } else {
            context = CIContext(options: [.cacheIntermediates: false])
            photoContext = CIContext(options: [.workingFormat: CIFormat.RGBAh])
        }
    }

    func process(_ input: CIImage, effects: EffectSettings, seed: CGFloat) -> CIImage {
        var image = input
        if effects.mirror {
            image = mirrored(image)
        }
        if abs(effects.anamorphic - 1) > 0.001 {
            image = desqueeze(image, factor: effects.anamorphic)
        }
        if let aspect = effects.cropAspect {
            image = crop(image, to: aspect)
        }
        image = applyLook(image, look: effects.look, strength: effects.lookStrength, logInput: effects.logInput)
        if effects.halation > 0.001 {
            image = applyHalation(image, amount: effects.halation)
        }
        if effects.bloom > 0.001 {
            image = applyBloom(image, amount: effects.bloom)
        }
        if effects.vignette > 0.001 {
            image = applyVignette(image, amount: effects.vignette)
        }
        if effects.grain > 0.001 {
            image = applyGrain(image, amount: effects.grain, size: effects.grainSize, seed: seed)
        }
        if let aspect = effects.letterboxAspect {
            image = letterbox(image, aspect: aspect)
        }
        if let stamp = effects.dateStamp {
            image = applyDateStamp(image, config: stamp)
        }
        return image
    }

    func applyLook(_ image: CIImage, look: FilmLook, strength: Double, logInput: Bool) -> CIImage {
        guard let cube = LookCubeCache.shared.cube(for: look, strength: strength, logInput: logInput) else {
            return image
        }
        if logInput {
            let filter = CIFilter.colorCube()
            filter.inputImage = image
            filter.cubeDimension = Float(cube.dimension)
            filter.cubeData = cube.data
            guard let output = filter.outputImage else { return image }
            return output.matchedToWorkingSpace(from: sRGB) ?? output
        }
        let filter = CIFilter.colorCubeWithColorSpace()
        filter.inputImage = image
        filter.cubeDimension = Float(cube.dimension)
        filter.cubeData = cube.data
        filter.colorSpace = sRGB
        return filter.outputImage ?? image
    }

    func mirrored(_ image: CIImage) -> CIImage {
        let extent = image.extent
        let transform = CGAffineTransform(translationX: extent.minX + extent.maxX, y: 0).scaledBy(x: -1, y: 1)
        return image.transformed(by: transform)
    }

    func desqueeze(_ image: CIImage, factor: Double) -> CIImage {
        let extent = image.extent
        let horizontal = extent.width >= extent.height
        let scale = horizontal ? CGAffineTransform(scaleX: CGFloat(factor), y: 1) : CGAffineTransform(scaleX: 1, y: CGFloat(factor))
        let scaled = image.transformed(by: scale)
        return scaled.transformed(by: CGAffineTransform(translationX: -scaled.extent.minX, y: -scaled.extent.minY))
    }

    func cropRect(for extent: CGRect, aspect: AspectRatioChoice) -> CGRect {
        let ratio = CGFloat(aspect.ratio)
        let landscape = extent.width >= extent.height
        var width = extent.width
        var height = extent.height
        if landscape {
            if width / height > ratio {
                width = height * ratio
            } else {
                height = width / ratio
            }
        } else {
            if height / width > ratio {
                height = width * ratio
            } else {
                width = height / ratio
            }
        }
        width = floor(width / 2) * 2
        height = floor(height / 2) * 2
        return CGRect(x: extent.midX - width / 2, y: extent.midY - height / 2, width: width, height: height).integral
    }

    func crop(_ image: CIImage, to aspect: AspectRatioChoice) -> CIImage {
        let rect = cropRect(for: image.extent, aspect: aspect)
        let cropped = image.cropped(to: rect)
        return cropped.transformed(by: CGAffineTransform(translationX: -rect.minX, y: -rect.minY))
    }

    func letterbox(_ image: CIImage, aspect: AspectRatioChoice) -> CIImage {
        let extent = image.extent
        let inner = cropRect(for: extent, aspect: aspect)
        let black = CIImage(color: CIColor(red: 0, green: 0, blue: 0)).cropped(to: extent)
        return image.cropped(to: inner).composited(over: black)
    }

    func applyGrain(_ image: CIImage, amount: Double, size: Double, seed: CGFloat) -> CIImage {
        guard let noiseSource = CIFilter.randomGenerator().outputImage else { return image }
        let extent = image.extent
        let shortSide = min(extent.width, extent.height)
        let scale = CGFloat(max(size, 0.5)) * max(1, shortSide / 1080)
        let offsetX = (seed * 137.0).truncatingRemainder(dividingBy: 4096)
        let offsetY = (seed * 271.0).truncatingRemainder(dividingBy: 4096)
        let noise = noiseSource
            .transformed(by: CGAffineTransform(translationX: offsetX, y: offsetY))
            .transformed(by: CGAffineTransform(scaleX: scale, y: scale))
            .cropped(to: extent)
        let strength = CGFloat(amount) * 0.16
        let matrix = CIFilter.colorMatrix()
        matrix.inputImage = noise
        matrix.rVector = CIVector(x: strength * 2, y: 0, z: 0, w: 0)
        matrix.gVector = CIVector(x: strength * 2, y: 0, z: 0, w: 0)
        matrix.bVector = CIVector(x: strength * 2, y: 0, z: 0, w: 0)
        matrix.aVector = CIVector(x: 0, y: 0, z: 0, w: 0)
        matrix.biasVector = CIVector(x: -strength, y: -strength, z: -strength, w: 0)
        guard let grain = matrix.outputImage else { return image }
        let add = CIFilter.additionCompositing()
        add.inputImage = grain
        add.backgroundImage = image
        return add.outputImage?.cropped(to: extent) ?? image
    }

    func applyHalation(_ image: CIImage, amount: Double) -> CIImage {
        let extent = image.extent
        let shortSide = min(extent.width, extent.height)
        let threshold: CGFloat = 0.72
        let k: CGFloat = 1 / (1 - threshold)
        let matrix = CIFilter.colorMatrix()
        matrix.inputImage = image
        matrix.rVector = CIVector(x: 0.2126 * k, y: 0.7152 * k, z: 0.0722 * k, w: 0)
        matrix.gVector = CIVector(x: 0.2126 * k * 0.28, y: 0.7152 * k * 0.28, z: 0.0722 * k * 0.28, w: 0)
        matrix.bVector = CIVector(x: 0.2126 * k * 0.1, y: 0.7152 * k * 0.1, z: 0.0722 * k * 0.1, w: 0)
        matrix.aVector = CIVector(x: 0, y: 0, z: 0, w: 0)
        matrix.biasVector = CIVector(x: -threshold * k, y: -threshold * k * 0.28, z: -threshold * k * 0.1, w: 0)
        guard let highlights = matrix.outputImage else { return image }
        let clamp = CIFilter.colorClamp()
        clamp.inputImage = highlights
        clamp.minComponents = CIVector(x: 0, y: 0, z: 0, w: 0)
        clamp.maxComponents = CIVector(x: 1, y: 1, z: 1, w: 1)
        guard let clamped = clamp.outputImage else { return image }
        let radius = Double(shortSide) * 0.012
        let glow = clamped.clampedToExtent().applyingGaussianBlur(sigma: radius).cropped(to: extent)
        let scaleMatrix = CIFilter.colorMatrix()
        scaleMatrix.inputImage = glow
        let s = CGFloat(amount) * 0.9
        scaleMatrix.rVector = CIVector(x: s, y: 0, z: 0, w: 0)
        scaleMatrix.gVector = CIVector(x: 0, y: s, z: 0, w: 0)
        scaleMatrix.bVector = CIVector(x: 0, y: 0, z: s, w: 0)
        scaleMatrix.aVector = CIVector(x: 0, y: 0, z: 0, w: 0)
        scaleMatrix.biasVector = CIVector(x: 0, y: 0, z: 0, w: 0)
        guard let scaled = scaleMatrix.outputImage else { return image }
        let add = CIFilter.additionCompositing()
        add.inputImage = scaled
        add.backgroundImage = image
        return add.outputImage?.cropped(to: extent) ?? image
    }

    func applyBloom(_ image: CIImage, amount: Double) -> CIImage {
        let extent = image.extent
        let shortSide = min(extent.width, extent.height)
        let bloom = CIFilter.bloom()
        bloom.inputImage = image.clampedToExtent()
        bloom.radius = Float(shortSide * 0.02)
        bloom.intensity = Float(amount)
        return bloom.outputImage?.cropped(to: extent) ?? image
    }

    func applyVignette(_ image: CIImage, amount: Double) -> CIImage {
        let extent = image.extent
        let vignette = CIFilter.vignetteEffect()
        vignette.inputImage = image
        vignette.center = CGPoint(x: extent.midX, y: extent.midY)
        vignette.radius = Float(hypot(extent.width, extent.height) * 0.5)
        vignette.intensity = Float(amount)
        vignette.falloff = 0.55
        return vignette.outputImage?.cropped(to: extent) ?? image
    }

    func stampText(for config: DateStampConfig) -> String {
        stampLock.lock()
        let formatter: DateFormatter
        if let cached = stampFormatters[config.format.pattern] {
            formatter = cached
        } else {
            let created = DateFormatter()
            created.locale = Locale(identifier: "en_US_POSIX")
            created.dateFormat = config.format.pattern
            stampFormatters[config.format.pattern] = created
            formatter = created
        }
        let text = formatter.string(from: config.date)
        stampLock.unlock()
        return text
    }

    func stampImage(text: String, height: CGFloat, color: DateStampColor) -> CIImage? {
        let key = "\(text)|\(Int(height))|\(color.rawValue)"
        stampLock.lock()
        if let cached = stampCache[key] {
            stampLock.unlock()
            return cached
        }
        stampLock.unlock()
        let fontSize = max(height, 8)
        let font = CTFontCreateWithName("Menlo-Bold" as CFString, fontSize, nil)
        let rgb = color.rgb
        let textColor = CGColor(srgbRed: CGFloat(rgb.0), green: CGFloat(rgb.1), blue: CGFloat(rgb.2), alpha: 0.95)
        let glowColor = CGColor(srgbRed: CGFloat(rgb.0), green: CGFloat(rgb.1) * 0.6, blue: CGFloat(rgb.2) * 0.4, alpha: 0.85)
        let attributes: [NSAttributedString.Key: Any] = [
            NSAttributedString.Key(kCTFontAttributeName as String): font,
            NSAttributedString.Key(kCTForegroundColorAttributeName as String): textColor,
            NSAttributedString.Key(kCTKernAttributeName as String): fontSize * 0.08
        ]
        let attributed = NSAttributedString(string: text, attributes: attributes)
        let line = CTLineCreateWithAttributedString(attributed)
        let bounds = CTLineGetBoundsWithOptions(line, [])
        let padding = fontSize * 0.6
        let width = Int(ceil(bounds.width + padding * 2))
        let heightPx = Int(ceil(bounds.height + padding * 2))
        guard width > 0, heightPx > 0, let ctx = CGContext(data: nil, width: width, height: heightPx, bitsPerComponent: 8, bytesPerRow: 0, space: sRGB, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else {
            return nil
        }
        ctx.setShadow(offset: .zero, blur: fontSize * 0.45, color: glowColor)
        ctx.textPosition = CGPoint(x: padding - bounds.minX, y: padding - bounds.minY)
        CTLineDraw(line, ctx)
        guard let cg = ctx.makeImage() else { return nil }
        let image = CIImage(cgImage: cg).applyingGaussianBlur(sigma: Double(fontSize) * 0.02)
        stampLock.lock()
        if stampCache.count > 16 {
            stampCache.removeAll()
        }
        stampCache[key] = image
        stampLock.unlock()
        return image
    }

    func applyDateStamp(_ image: CIImage, config: DateStampConfig) -> CIImage {
        let extent = image.extent
        let shortSide = min(extent.width, extent.height)
        let text = stampText(for: config)
        guard let stamp = stampImage(text: text, height: shortSide * 0.038, color: config.color) else { return image }
        let margin = shortSide * 0.035
        let stampExtent = stamp.extent
        let x = extent.maxX - stampExtent.width - margin
        let y = extent.minY + margin
        let placed = stamp.transformed(by: CGAffineTransform(translationX: x - stampExtent.minX, y: y - stampExtent.minY))
        return placed.composited(over: image).cropped(to: extent)
    }

    func adjust(_ input: CIImage, with adjustments: PhotoAdjustments) -> CIImage {
        var image = input
        let extent = input.extent
        if adjustments.exposure != 0 {
            let f = CIFilter.exposureAdjust()
            f.inputImage = image
            f.ev = Float(adjustments.exposure)
            image = f.outputImage ?? image
        }
        if adjustments.warmth != 0 || adjustments.tint != 0 {
            let f = CIFilter.temperatureAndTint()
            f.inputImage = image
            f.neutral = CIVector(x: 6500, y: 0)
            f.targetNeutral = CIVector(x: 6500 - CGFloat(adjustments.warmth) * 2500, y: CGFloat(adjustments.tint) * 60)
            image = f.outputImage ?? image
        }
        if adjustments.highlights != 0 || adjustments.shadows != 0 {
            let f = CIFilter.highlightShadowAdjust()
            f.inputImage = image
            f.highlightAmount = Float(1 - min(max(adjustments.highlights, 0), 1) * 0.8)
            f.shadowAmount = Float(adjustments.shadows)
            f.radius = Float(min(extent.width, extent.height) * 0.01)
            image = f.outputImage ?? image
        }
        if adjustments.contrast != 0 || adjustments.saturation != 0 {
            let f = CIFilter.colorControls()
            f.inputImage = image
            f.contrast = Float(1 + adjustments.contrast * 0.5)
            f.saturation = Float(1 + adjustments.saturation)
            f.brightness = 0
            image = f.outputImage ?? image
        }
        if adjustments.clarity > 0 {
            let f = CIFilter.unsharpMask()
            f.inputImage = image
            f.radius = Float(min(extent.width, extent.height) * 0.015)
            f.intensity = Float(adjustments.clarity * 0.6)
            image = f.outputImage ?? image
        }
        if adjustments.noiseReduction > 0 {
            let f = CIFilter.noiseReduction()
            f.inputImage = image
            f.noiseLevel = Float(adjustments.noiseReduction * 0.06)
            f.sharpness = 0.4
            image = f.outputImage ?? image
        }
        if adjustments.sharpness > 0 {
            let f = CIFilter.sharpenLuminance()
            f.inputImage = image
            f.sharpness = Float(adjustments.sharpness * 1.2)
            f.radius = 1.5
            image = f.outputImage ?? image
        }
        if adjustments.straighten != 0 {
            let f = CIFilter.straighten()
            f.inputImage = image
            f.angle = Float(adjustments.straighten * Double.pi / 180)
            image = f.outputImage ?? image
        }
        return image.cropped(to: extent)
    }

    func upscale(_ input: CIImage, factor: Double, enhance: Bool) -> CIImage {
        let extent = input.extent
        let longSide = max(extent.width, extent.height)
        let maxFactor = Double(16384 / max(longSide, 1))
        let pixelLimit = sqrt(150_000_000.0 / Double(max(extent.width * extent.height, 1)))
        let actual = max(1.0, min(factor, maxFactor, pixelLimit))
        var image = input.transformed(by: CGAffineTransform(translationX: -extent.minX, y: -extent.minY))
        if enhance {
            let denoise = CIFilter.noiseReduction()
            denoise.inputImage = image
            denoise.noiseLevel = 0.012
            denoise.sharpness = 0.5
            image = denoise.outputImage ?? image
        }
        let lanczos = CIFilter.lanczosScaleTransform()
        lanczos.inputImage = image.clampedToExtent()
        lanczos.scale = Float(actual)
        lanczos.aspectRatio = 1
        let target = CGRect(x: 0, y: 0, width: floor(extent.width * CGFloat(actual)), height: floor(extent.height * CGFloat(actual)))
        var output = (lanczos.outputImage ?? image).cropped(to: target)
        if enhance {
            let sharpen = CIFilter.sharpenLuminance()
            sharpen.inputImage = output
            sharpen.sharpness = Float(0.35 + 0.1 * actual)
            sharpen.radius = Float(1.2 * actual)
            output = sharpen.outputImage ?? output
            let detail = CIFilter.unsharpMask()
            detail.inputImage = output
            detail.radius = Float(2.5 * actual)
            detail.intensity = 0.25
            output = detail.outputImage ?? output
        }
        return output.cropped(to: target)
    }

    func subjectMask(for image: CIImage) -> CIImage? {
        let extent = image.extent
        let request = VNGeneratePersonSegmentationRequest()
        request.qualityLevel = .accurate
        request.outputPixelFormat = kCVPixelFormatType_OneComponent8
        let handler = VNImageRequestHandler(ciImage: image, options: [:])
        if (try? handler.perform([request])) != nil, let buffer = request.results?.first?.pixelBuffer {
            let mask = CIImage(cvPixelBuffer: buffer)
            let average = averageLuminance(of: mask)
            if average > 0.01 {
                let sx = extent.width / mask.extent.width
                let sy = extent.height / mask.extent.height
                return mask.transformed(by: CGAffineTransform(scaleX: sx, y: sy).concatenating(CGAffineTransform(translationX: extent.minX, y: extent.minY))).cropped(to: extent)
            }
        }
        let saliency = VNGenerateObjectnessBasedSaliencyImageRequest()
        let saliencyHandler = VNImageRequestHandler(ciImage: image, options: [:])
        guard (try? saliencyHandler.perform([saliency])) != nil, let heat = saliency.results?.first?.pixelBuffer else {
            return nil
        }
        var mask = CIImage(cvPixelBuffer: heat)
        let sx = extent.width / mask.extent.width
        let sy = extent.height / mask.extent.height
        mask = mask.transformed(by: CGAffineTransform(scaleX: sx, y: sy).concatenating(CGAffineTransform(translationX: extent.minX, y: extent.minY)))
        mask = mask.clampedToExtent().applyingGaussianBlur(sigma: Double(min(extent.width, extent.height)) * 0.02).cropped(to: extent)
        let contrast = CIFilter.colorControls()
        contrast.inputImage = mask
        contrast.contrast = 2.2
        contrast.brightness = 0.1
        contrast.saturation = 0
        return contrast.outputImage?.cropped(to: extent)
    }

    func portraitBlur(_ image: CIImage, amount: Double) -> CIImage? {
        guard let mask = subjectMask(for: image) else { return nil }
        let extent = image.extent
        let softMask = mask.clampedToExtent().applyingGaussianBlur(sigma: Double(min(extent.width, extent.height)) * 0.004).cropped(to: extent)
        let radius = Double(min(extent.width, extent.height)) * 0.012 * max(amount, 0.05) * 2
        let background = image.clampedToExtent().applyingGaussianBlur(sigma: radius).cropped(to: extent)
        let blend = CIFilter.blendWithMask()
        blend.inputImage = image
        blend.backgroundImage = background
        blend.maskImage = softMask
        return blend.outputImage?.cropped(to: extent)
    }

    func averageLuminance(of image: CIImage) -> Double {
        let filter = CIFilter.areaAverage()
        filter.inputImage = image
        filter.extent = image.extent
        guard let output = filter.outputImage else { return 0 }
        var pixel = [UInt8](repeating: 0, count: 4)
        context.render(output, toBitmap: &pixel, rowBytes: 4, bounds: CGRect(x: 0, y: 0, width: 1, height: 1), format: .RGBA8, colorSpace: nil)
        return (Double(pixel[0]) * 0.2126 + Double(pixel[1]) * 0.7152 + Double(pixel[2]) * 0.0722) / 255
    }

    func luminanceMask(of image: CIImage, power: Double, invert: Bool) -> CIImage {
        let extent = image.extent
        let matrix = CIFilter.colorMatrix()
        matrix.inputImage = image
        let w = CIVector(x: 0.2126, y: 0.7152, z: 0.0722, w: 0)
        matrix.rVector = w
        matrix.gVector = w
        matrix.bVector = w
        matrix.aVector = CIVector(x: 0, y: 0, z: 0, w: 1)
        matrix.biasVector = CIVector(x: 0, y: 0, z: 0, w: 0)
        var mask = matrix.outputImage ?? image
        if invert {
            let inv = CIFilter.colorInvert()
            inv.inputImage = mask
            mask = inv.outputImage ?? mask
        }
        let gamma = CIFilter.gammaAdjust()
        gamma.inputImage = mask
        gamma.power = Float(power)
        mask = gamma.outputImage ?? mask
        return mask.clampedToExtent().applyingGaussianBlur(sigma: Double(min(extent.width, extent.height)) * 0.008).cropped(to: extent)
    }

    func mergeHDR(under: CIImage, normal: CIImage, over: CIImage) -> CIImage {
        let extent = normal.extent
        let shadowMask = luminanceMask(of: normal, power: 1.8, invert: true)
        let highlightMask = luminanceMask(of: normal, power: 2.2, invert: false)
        let lift = CIFilter.blendWithMask()
        lift.inputImage = over.cropped(to: extent)
        lift.backgroundImage = normal
        lift.maskImage = shadowMask
        let lifted = lift.outputImage ?? normal
        let recover = CIFilter.blendWithMask()
        recover.inputImage = under.cropped(to: extent)
        recover.backgroundImage = lifted
        recover.maskImage = highlightMask
        let merged = recover.outputImage ?? lifted
        let local = CIFilter.highlightShadowAdjust()
        local.inputImage = merged
        local.shadowAmount = 0.25
        local.highlightAmount = 0.9
        local.radius = Float(min(extent.width, extent.height) * 0.01)
        return (local.outputImage ?? merged).cropped(to: extent)
    }

    func normalizedProperties(_ properties: [String: Any]) -> [String: Any] {
        var props = properties
        props[kCGImagePropertyOrientation as String] = 1
        if var tiff = props[kCGImagePropertyTIFFDictionary as String] as? [String: Any] {
            tiff[kCGImagePropertyTIFFOrientation as String] = 1
            tiff[kCGImagePropertyTIFFSoftware as String] = "Lumora"
            props[kCGImagePropertyTIFFDictionary as String] = tiff
        } else {
            props[kCGImagePropertyTIFFDictionary as String] = [kCGImagePropertyTIFFOrientation as String: 1, kCGImagePropertyTIFFSoftware as String: "Lumora"]
        }
        props.removeValue(forKey: kCGImagePropertyPixelWidth as String)
        props.removeValue(forKey: kCGImagePropertyPixelHeight as String)
        if var exif = props[kCGImagePropertyExifDictionary as String] as? [String: Any] {
            exif.removeValue(forKey: kCGImagePropertyExifPixelXDimension as String)
            exif.removeValue(forKey: kCGImagePropertyExifPixelYDimension as String)
            props[kCGImagePropertyExifDictionary as String] = exif
        }
        return props
    }

    func encode(_ image: CIImage, format: OutputImageFormat, quality: Double, properties: [String: Any]?, colorSpace: CGColorSpace? = nil) -> Data? {
        let extent = image.extent
        let normalized = image.transformed(by: CGAffineTransform(translationX: -extent.minX, y: -extent.minY))
        var output = normalized
        if let properties {
            output = normalized.settingProperties(normalizedProperties(properties))
        }
        let space = colorSpace ?? displayP3
        let qualityKey = CIImageRepresentationOption(rawValue: kCGImageDestinationLossyCompressionQuality as String)
        switch format {
        case .heif:
            return photoContext.heifRepresentation(of: output, format: .RGBA8, colorSpace: space, options: [qualityKey: quality])
        case .jpeg:
            return photoContext.jpegRepresentation(of: output, colorSpace: space, options: [qualityKey: quality])
        case .png:
            return photoContext.pngRepresentation(of: output, format: .RGBA8, colorSpace: space, options: [:])
        case .tiff:
            return photoContext.tiffRepresentation(of: output, format: .RGBA8, colorSpace: space, options: [:])
        }
    }

    func thumbnail(from data: Data, maxPixel: Int) -> UIImage? {
        guard let source = CGImageSourceCreateWithData(data as CFData, nil) else { return nil }
        let options: [CFString: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceThumbnailMaxPixelSize: maxPixel
        ]
        guard let cg = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary) else { return nil }
        return UIImage(cgImage: cg)
    }

    func thumbnail(from image: CIImage, maxPixel: CGFloat) -> UIImage? {
        let extent = image.extent
        guard extent.width > 0, extent.height > 0 else { return nil }
        let scale = min(1, maxPixel / max(extent.width, extent.height))
        let scaled = image.transformed(by: CGAffineTransform(scaleX: scale, y: scale))
        guard let cg = context.createCGImage(scaled, from: scaled.extent) else { return nil }
        return UIImage(cgImage: cg)
    }

    func cgImage(_ image: CIImage) -> CGImage? {
        photoContext.createCGImage(image, from: image.extent, format: .RGBA8, colorSpace: displayP3)
    }
}
