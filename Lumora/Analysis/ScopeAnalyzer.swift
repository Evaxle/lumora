import CoreImage
import Foundation
import ImageIO
import QuartzCore

struct ScopeData {
    var bins = 64
    var luma: [Float] = []
    var red: [Float] = []
    var green: [Float] = []
    var blue: [Float] = []
    var columns = 80
    var rows = 48
    var waveform: [Float] = []
    var paradeR: [Float] = []
    var paradeG: [Float] = []
    var paradeB: [Float] = []
    var vectorSize = 48
    var vector: [Float] = []
    var highlightClip: Double = 0
    var shadowClip: Double = 0
    var averageLuma: Double = 0.5
    var averageRGB: (Double, Double, Double) = (0.5, 0.5, 0.5)

    static let empty = ScopeData()
}

final class ScopeAnalyzer {
    var onResult: ((ScopeData) -> Void)?
    private let busy = AtomicFlag()
    private let queue = DispatchQueue(label: "lumora.scopes", qos: .utility)
    private var lastRun: CFTimeInterval = 0
    private let sRGB = CGColorSpace(name: CGColorSpace.sRGB)
    var interval: CFTimeInterval = 0.12

    func submit(_ buffer: CVPixelBuffer, orientation: CGImagePropertyOrientation, logEncoded: Bool) {
        let now = CACurrentMediaTime()
        guard now - lastRun >= interval else { return }
        guard busy.trySet() else { return }
        lastRun = now
        let image: CIImage
        if logEncoded {
            image = CIImage(cvPixelBuffer: buffer, options: [.colorSpace: NSNull()])
        } else {
            image = CIImage(cvPixelBuffer: buffer)
        }
        let oriented = image.oriented(orientation)
        let extent = oriented.extent
        let targetWidth: CGFloat = 160
        let scale = targetWidth / max(extent.width, 1)
        let small = oriented.transformed(by: CGAffineTransform(scaleX: scale, y: scale))
        let smallExtent = small.extent.integral
        let width = Int(smallExtent.width)
        let height = Int(smallExtent.height)
        guard width > 4, height > 4 else {
            busy.clear()
            return
        }
        var pixels = [UInt8](repeating: 0, count: width * height * 4)
        ImagePipeline.shared.context.render(small, toBitmap: &pixels, rowBytes: width * 4, bounds: smallExtent, format: .RGBA8, colorSpace: sRGB)
        queue.async { [weak self] in
            guard let self else { return }
            let data = ScopeAnalyzer.analyze(pixels: pixels, width: width, height: height)
            self.busy.clear()
            self.onResult?(data)
        }
    }

    static func analyze(pixels: [UInt8], width: Int, height: Int) -> ScopeData {
        var data = ScopeData()
        let bins = data.bins
        let columns = data.columns
        let rows = data.rows
        let vSize = data.vectorSize
        var luma = [Float](repeating: 0, count: bins)
        var red = [Float](repeating: 0, count: bins)
        var green = [Float](repeating: 0, count: bins)
        var blue = [Float](repeating: 0, count: bins)
        var wave = [Float](repeating: 0, count: columns * rows)
        var pr = [Float](repeating: 0, count: columns * rows)
        var pg = [Float](repeating: 0, count: columns * rows)
        var pb = [Float](repeating: 0, count: columns * rows)
        var vector = [Float](repeating: 0, count: vSize * vSize)
        var highlight = 0
        var shadow = 0
        var sumY = 0.0
        var sumR = 0.0
        var sumG = 0.0
        var sumB = 0.0
        let total = width * height
        for y in 0..<height {
            let rowStart = y * width * 4
            for x in 0..<width {
                let i = rowStart + x * 4
                let r = Double(pixels[i])
                let g = Double(pixels[i + 1])
                let b = Double(pixels[i + 2])
                let lumaValue = 0.2126 * r + 0.7152 * g + 0.0722 * b
                sumY += lumaValue
                sumR += r
                sumG += g
                sumB += b
                let yBin = min(Int(lumaValue) * bins / 256, bins - 1)
                luma[yBin] += 1
                red[min(Int(r) * bins / 256, bins - 1)] += 1
                green[min(Int(g) * bins / 256, bins - 1)] += 1
                blue[min(Int(b) * bins / 256, bins - 1)] += 1
                if lumaValue > 250 { highlight += 1 }
                if lumaValue < 5 { shadow += 1 }
                let column = min(x * columns / width, columns - 1)
                let waveRow = min(Int(lumaValue / 255 * Double(rows - 1)), rows - 1)
                wave[waveRow * columns + column] += 1
                let paradeColumn = min(x * (columns / 3) / width, columns / 3 - 1)
                let rRow = min(Int(r / 255 * Double(rows - 1)), rows - 1)
                let gRow = min(Int(g / 255 * Double(rows - 1)), rows - 1)
                let bRow = min(Int(b / 255 * Double(rows - 1)), rows - 1)
                pr[rRow * columns + paradeColumn] += 1
                pg[gRow * columns + paradeColumn + columns / 3] += 1
                pb[bRow * columns + paradeColumn + 2 * (columns / 3)] += 1
                let cb = -0.1146 * r - 0.3854 * g + 0.5 * b
                let cr = 0.5 * r - 0.4542 * g - 0.0458 * b
                let vx = min(max(Int((cb / 255 + 0.5) * Double(vSize)), 0), vSize - 1)
                let vy = min(max(Int((0.5 - cr / 255) * Double(vSize)), 0), vSize - 1)
                vector[vy * vSize + vx] += 1
            }
        }
        data.luma = normalize(luma)
        data.red = normalize(red)
        data.green = normalize(green)
        data.blue = normalize(blue)
        data.waveform = normalize(wave)
        data.paradeR = normalize(pr)
        data.paradeG = normalize(pg)
        data.paradeB = normalize(pb)
        data.vector = normalize(vector)
        let count = Double(max(total, 1))
        data.highlightClip = Double(highlight) / count
        data.shadowClip = Double(shadow) / count
        data.averageLuma = sumY / count / 255
        data.averageRGB = (sumR / count / 255, sumG / count / 255, sumB / count / 255)
        return data
    }

    static func normalize(_ values: [Float]) -> [Float] {
        let peak = values.max() ?? 0
        guard peak > 0 else { return values }
        return values.map { sqrt($0 / peak) }
    }
}
