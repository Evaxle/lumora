import AVFoundation
import AVKit
import CoreImage
import CoreImage.CIFilterBuiltins
import MetalKit
import SwiftUI
import UIKit

final class PreviewHostView: UIView {
    let previewLayer: AVCaptureVideoPreviewLayer

    init(previewLayer: AVCaptureVideoPreviewLayer) {
        self.previewLayer = previewLayer
        super.init(frame: .zero)
        backgroundColor = .black
        layer.addSublayer(previewLayer)
    }

    required init?(coder: NSCoder) {
        fatalError("init(coder:) is not supported")
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        previewLayer.frame = bounds
        CATransaction.commit()
    }
}

struct CameraPreviewView: UIViewRepresentable {
    let previewLayer: AVCaptureVideoPreviewLayer

    func makeUIView(context: Context) -> PreviewHostView {
        PreviewHostView(previewLayer: previewLayer)
    }

    func updateUIView(_ uiView: PreviewHostView, context: Context) {
        uiView.setNeedsLayout()
    }
}

final class AssistRenderer {
    static let shared = AssistRenderer()

    private var falseColorGradient: CIImage?

    func falseColorMap() -> CIImage? {
        if let falseColorGradient {
            return falseColorGradient
        }
        let width = 256
        var pixels = [UInt8](repeating: 0, count: width * 4)
        for x in 0..<width {
            let v = Double(x) / 255.0
            var color: (Double, Double, Double)
            switch v {
            case ..<0.025: color = (0.45, 0.1, 0.65)
            case ..<0.1: color = (0.1, 0.3, 0.95)
            case ..<0.38: color = (v * 0.9, v * 0.9, v * 0.9)
            case ..<0.47: color = (0.2, 0.75, 0.25)
            case ..<0.52: color = (v * 0.9, v * 0.9, v * 0.9)
            case ..<0.58: color = (1.0, 0.55, 0.7)
            case ..<0.85: color = (v * 0.92, v * 0.92, v * 0.92)
            case ..<0.97: color = (1.0, 0.9, 0.1)
            default: color = (1.0, 0.1, 0.1)
            }
            pixels[x * 4] = UInt8(min(max(color.0 * 255, 0), 255))
            pixels[x * 4 + 1] = UInt8(min(max(color.1 * 255, 0), 255))
            pixels[x * 4 + 2] = UInt8(min(max(color.2 * 255, 0), 255))
            pixels[x * 4 + 3] = 255
        }
        let data = Data(pixels)
        let image = CIImage(bitmapData: data, bytesPerRow: width * 4, size: CGSize(width: width, height: 1), format: .RGBA8, colorSpace: CGColorSpace(name: CGColorSpace.sRGB))
        falseColorGradient = image
        return image
    }

    func lumaMask(_ image: CIImage) -> CIImage {
        let matrix = CIFilter.colorMatrix()
        matrix.inputImage = image
        let w = CIVector(x: 0.2126, y: 0.7152, z: 0.0722, w: 0)
        matrix.rVector = w
        matrix.gVector = w
        matrix.bVector = w
        matrix.aVector = CIVector(x: 0, y: 0, z: 0, w: 1)
        matrix.biasVector = CIVector(x: 0, y: 0, z: 0, w: 0)
        return matrix.outputImage ?? image
    }

    func applyAssists(_ input: CIImage, state: PreviewRenderState) -> CIImage {
        var image = input
        let extent = input.extent
        switch state.exposureAssist {
        case .falseColor:
            if let gradient = falseColorMap() {
                let map = CIFilter.colorMap()
                map.inputImage = lumaMask(input)
                map.gradientImage = gradient
                image = map.outputImage?.cropped(to: extent) ?? image
            }
        case .zebras:
            let threshold = CIFilter.colorThreshold()
            threshold.inputImage = lumaMask(input)
            threshold.threshold = Float(state.zebraThreshold)
            if let mask = threshold.outputImage {
                let stripes = CIFilter.stripesGenerator()
                stripes.center = .zero
                stripes.color0 = CIColor(red: 1, green: 1, blue: 1)
                stripes.color1 = CIColor(red: 0, green: 0, blue: 0)
                stripes.width = Float(max(extent.width, extent.height) / 160)
                stripes.sharpness = 1
                if let pattern = stripes.outputImage?.transformed(by: CGAffineTransform(rotationAngle: .pi / 4)).cropped(to: extent) {
                    let combine = CIFilter.multiplyCompositing()
                    combine.inputImage = pattern
                    combine.backgroundImage = mask
                    if let stripeMask = combine.outputImage {
                        let blend = CIFilter.blendWithMask()
                        blend.inputImage = CIImage(color: CIColor(red: 0.95, green: 0.95, blue: 0.95)).cropped(to: extent)
                        blend.backgroundImage = image
                        blend.maskImage = stripeMask
                        image = blend.outputImage?.cropped(to: extent) ?? image
                    }
                }
            }
        case .off:
            break
        }
        if state.peaking {
            let edges = CIFilter.edges()
            edges.inputImage = lumaMask(input)
            edges.intensity = Float(4 + state.peakingSensitivity * 10)
            if let edgeImage = edges.outputImage {
                let threshold = CIFilter.colorThreshold()
                threshold.inputImage = lumaMask(edgeImage)
                threshold.threshold = Float(0.55 - state.peakingSensitivity * 0.35)
                if let mask = threshold.outputImage {
                    let rgb = state.peakingColor.rgb
                    let blend = CIFilter.blendWithMask()
                    blend.inputImage = CIImage(color: CIColor(red: CGFloat(rgb.0), green: CGFloat(rgb.1), blue: CGFloat(rgb.2))).cropped(to: extent)
                    blend.backgroundImage = image
                    blend.maskImage = mask
                    image = blend.outputImage?.cropped(to: extent) ?? image
                }
            }
        }
        return image
    }
}

final class MetalPreviewView: MTKView {
    var frameStore: FrameStore?
    private var lastStamp = -1
    private var commandQueue: MTLCommandQueue?
    private let pipeline = ImagePipeline.shared
    private let outputSpace = CGColorSpace(name: CGColorSpace.sRGB)

    init() {
        let metalDevice = ImagePipeline.shared.device ?? MTLCreateSystemDefaultDevice()
        super.init(frame: .zero, device: metalDevice)
        commandQueue = metalDevice?.makeCommandQueue()
        framebufferOnly = false
        colorPixelFormat = .bgra8Unorm
        preferredFramesPerSecond = 60
        enableSetNeedsDisplay = false
        isPaused = false
        isOpaque = true
        backgroundColor = .black
        clearColor = MTLClearColor(red: 0, green: 0, blue: 0, alpha: 1)
    }

    required init(coder: NSCoder) {
        fatalError("init(coder:) is not supported")
    }

    override func draw(_ rect: CGRect) {
        guard let store = frameStore, let latest = store.latest() else { return }
        let (image, stamp, state) = latest
        guard stamp != lastStamp else { return }
        lastStamp = stamp
        guard let drawable = currentDrawable, let commandBuffer = commandQueue?.makeCommandBuffer() else { return }
        let size = drawableSize
        guard size.width > 0, size.height > 0 else { return }

        var oriented = image.oriented(state.orientation)
        let originalExtent = oriented.extent
        oriented = oriented.transformed(by: CGAffineTransform(translationX: -originalExtent.minX, y: -originalExtent.minY))
        let full = oriented
        let fullExtent = full.extent
        var squeeze: CGFloat = 1
        if state.showLook && abs(state.effects.anamorphic - 1) > 0.001 {
            squeeze = CGFloat(state.effects.anamorphic)
        }
        let contentWidth = fullExtent.width * (fullExtent.width >= fullExtent.height ? squeeze : 1)
        let contentHeight = fullExtent.height * (fullExtent.width >= fullExtent.height ? 1 : squeeze)
        let scale = max(size.width / contentWidth, size.height / contentHeight)
        let sx = scale * (fullExtent.width >= fullExtent.height ? squeeze : 1)
        let sy = scale * (fullExtent.width >= fullExtent.height ? 1 : squeeze)
        var working = full.transformed(by: CGAffineTransform(scaleX: sx, y: sy))
        let scaledExtent = working.extent
        working = working.transformed(by: CGAffineTransform(translationX: -scaledExtent.minX - (scaledExtent.width - size.width) / 2, y: -scaledExtent.minY - (scaledExtent.height - size.height) / 2))
        let bounds = CGRect(origin: .zero, size: size)
        working = working.cropped(to: bounds)

        if state.showLook || state.logViewAssist {
            var effects = state.effects
            effects.anamorphic = 1
            effects.cropAspect = nil
            effects.letterboxAspect = nil
            effects.dateStamp = nil
            if !state.showLook {
                effects.look = .natural
                effects.grain = 0
                effects.halation = 0
                effects.bloom = 0
                effects.vignette = 0
            }
            working = pipeline.process(working, effects: effects, seed: CGFloat(stamp % 997))
        }
        if state.exposureAssist != .off || state.peaking {
            working = AssistRenderer.shared.applyAssists(working, state: state)
        }
        if state.loupe {
            let loupeSize = min(size.width, size.height) * 0.38
            let cropSide = min(fullExtent.width, fullExtent.height) * 0.12
            let cropRect = CGRect(x: fullExtent.midX - cropSide / 2, y: fullExtent.midY - cropSide / 2, width: cropSide, height: cropSide)
            let factor = loupeSize / cropSide
            var loupe = full.cropped(to: cropRect).transformed(by: CGAffineTransform(translationX: -cropRect.minX, y: -cropRect.minY)).transformed(by: CGAffineTransform(scaleX: factor, y: factor))
            if state.peaking {
                loupe = AssistRenderer.shared.applyAssists(loupe, state: state)
            }
            let margin = size.width * 0.03
            loupe = loupe.transformed(by: CGAffineTransform(translationX: size.width - loupeSize - margin, y: size.height - loupeSize - margin * 4))
            working = loupe.composited(over: working).cropped(to: bounds)
        }

        let destination = CIRenderDestination(mtlTexture: drawable.texture, commandBuffer: commandBuffer)
        destination.isFlipped = true
        destination.colorSpace = outputSpace
        _ = try? pipeline.context.startTask(toRender: working, to: destination)
        commandBuffer.present(drawable)
        commandBuffer.commit()
    }
}

struct MetalPreview: UIViewRepresentable {
    let frameStore: FrameStore

    func makeUIView(context: Context) -> MetalPreviewView {
        let view = MetalPreviewView()
        view.frameStore = frameStore
        return view
    }

    func updateUIView(_ uiView: MetalPreviewView, context: Context) {
        uiView.frameStore = frameStore
    }
}

final class HardwareShutterCoordinator {
    var onBegan: () -> Void = {}
    var onEnded: () -> Void = {}
    var interaction: AnyObject?
}

struct HardwareShutterView: UIViewRepresentable {
    var enabled: Bool
    var onBegan: () -> Void
    var onEnded: () -> Void

    func makeCoordinator() -> HardwareShutterCoordinator {
        HardwareShutterCoordinator()
    }

    func makeUIView(context: Context) -> UIView {
        let view = UIView()
        view.backgroundColor = .clear
        view.isUserInteractionEnabled = false
        let coordinator = context.coordinator
        coordinator.onBegan = onBegan
        coordinator.onEnded = onEnded
        if #available(iOS 17.2, *) {
            let interaction = AVCaptureEventInteraction { event in
                switch event.phase {
                case .began:
                    coordinator.onBegan()
                case .ended:
                    coordinator.onEnded()
                default:
                    break
                }
            }
            interaction.isEnabled = enabled
            view.addInteraction(interaction)
            coordinator.interaction = interaction
        }
        return view
    }

    func updateUIView(_ uiView: UIView, context: Context) {
        context.coordinator.onBegan = onBegan
        context.coordinator.onEnded = onEnded
        if #available(iOS 17.2, *) {
            if let interaction = context.coordinator.interaction as? AVCaptureEventInteraction {
                interaction.isEnabled = enabled
            }
        }
    }
}
