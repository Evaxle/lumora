import CoreImage
import CoreMedia
import Foundation
import ImageIO

struct PreviewRenderState {
    var effects = EffectSettings()
    var showLook = false
    var exposureAssist: ExposureAssist = .off
    var zebraThreshold: Double = 0.95
    var peaking = false
    var peakingColor: PeakingColor = .red
    var peakingSensitivity: Double = 0.5
    var loupe = false
    var mirrored = false
    var orientation: CGImagePropertyOrientation = .right
    var logViewAssist = false

    var needsMetal: Bool {
        showLook || exposureAssist != .off || peaking || loupe || logViewAssist
    }
}

final class FrameStore {
    private let lock = NSLock()
    private var image: CIImage?
    private var stamp: Int = 0
    private var state = PreviewRenderState()
    private var lastBuffer: CVPixelBuffer?
    private var lastTime: CMTime = .zero

    func push(_ buffer: CVPixelBuffer, time: CMTime, logEncoded: Bool) {
        let options: [CIImageOption: Any]? = logEncoded ? [.colorSpace: NSNull()] : nil
        let img = options.map { CIImage(cvPixelBuffer: buffer, options: $0) } ?? CIImage(cvPixelBuffer: buffer)
        lock.lock()
        image = img
        lastBuffer = buffer
        lastTime = time
        stamp &+= 1
        lock.unlock()
    }

    func latest() -> (CIImage, Int, PreviewRenderState)? {
        lock.lock()
        defer { lock.unlock() }
        guard let image else { return nil }
        return (image, stamp, state)
    }

    func latestBuffer() -> (CVPixelBuffer, CMTime)? {
        lock.lock()
        defer { lock.unlock() }
        guard let lastBuffer else { return nil }
        return (lastBuffer, lastTime)
    }

    func releaseBuffer() {
        lock.lock()
        lastBuffer = nil
        image = nil
        lock.unlock()
    }

    func update(_ change: (inout PreviewRenderState) -> Void) {
        lock.lock()
        change(&state)
        lock.unlock()
    }

    func currentState() -> PreviewRenderState {
        lock.lock()
        defer { lock.unlock() }
        return state
    }
}

final class AtomicFlag {
    private let lock = NSLock()
    private var value = false

    func trySet() -> Bool {
        lock.lock()
        defer { lock.unlock() }
        if value {
            return false
        }
        value = true
        return true
    }

    func clear() {
        lock.lock()
        value = false
        lock.unlock()
    }

    var isSet: Bool {
        lock.lock()
        defer { lock.unlock() }
        return value
    }
}
