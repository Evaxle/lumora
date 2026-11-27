import CoreImage
import Foundation
import simd

struct ImportedLUT: Codable, Identifiable, Equatable, Hashable {
    var id: String
    var name: String
    var fileName: String
    var isLog: Bool
}

struct CubeLUT {
    let dimension: Int
    let data: Data
}

struct CubeTable {
    let size: Int
    let values: [Float]
    let domainMin: SIMD3<Double>
    let domainMax: SIMD3<Double>

    func entry(_ r: Int, _ g: Int, _ b: Int) -> SIMD3<Double> {
        let index = ((b * size + g) * size + r) * 3
        return SIMD3<Double>(Double(values[index]), Double(values[index + 1]), Double(values[index + 2]))
    }

    func sample(_ color: SIMD3<Double>) -> SIMD3<Double> {
        let span = domainMax - domainMin
        var p = (color - domainMin) / SIMD3<Double>(max(span.x, 1e-6), max(span.y, 1e-6), max(span.z, 1e-6))
        p = simd_clamp(p, SIMD3<Double>(repeating: 0), SIMD3<Double>(repeating: 1))
        let scale = Double(size - 1)
        let fx = p.x * scale
        let fy = p.y * scale
        let fz = p.z * scale
        let x0 = min(Int(fx), size - 1)
        let y0 = min(Int(fy), size - 1)
        let z0 = min(Int(fz), size - 1)
        let x1 = min(x0 + 1, size - 1)
        let y1 = min(y0 + 1, size - 1)
        let z1 = min(z0 + 1, size - 1)
        let dx = fx - Double(x0)
        let dy = fy - Double(y0)
        let dz = fz - Double(z0)
        let c000 = entry(x0, y0, z0)
        let c100 = entry(x1, y0, z0)
        let c010 = entry(x0, y1, z0)
        let c110 = entry(x1, y1, z0)
        let c001 = entry(x0, y0, z1)
        let c101 = entry(x1, y0, z1)
        let c011 = entry(x0, y1, z1)
        let c111 = entry(x1, y1, z1)
        let c00 = c000 + (c100 - c000) * dx
        let c10 = c010 + (c110 - c010) * dx
        let c01 = c001 + (c101 - c001) * dx
        let c11 = c011 + (c111 - c011) * dx
        let c0 = c00 + (c10 - c00) * dy
        let c1 = c01 + (c11 - c01) * dy
        return c0 + (c1 - c0) * dz
    }
}

enum CubeParseError: Error, LocalizedError {
    case unreadable
    case unsupported
    case malformed

    var errorDescription: String? {
        switch self {
        case .unreadable: return "The LUT file could not be read."
        case .unsupported: return "Only 3D .cube LUTs are supported."
        case .malformed: return "The LUT file is malformed."
        }
    }
}

enum CubeFileParser {
    static func parse(url: URL) throws -> CubeTable {
        if let text = try? String(contentsOf: url, encoding: .utf8) {
            return try parse(text: text)
        }
        if let text = try? String(contentsOf: url, encoding: .isoLatin1) {
            return try parse(text: text)
        }
        throw CubeParseError.unreadable
    }

    static func parse(text: String) throws -> CubeTable {
        var size = 0
        var values: [Float] = []
        var domainMin = SIMD3<Double>(0, 0, 0)
        var domainMax = SIMD3<Double>(1, 1, 1)
        let hash = Character("#")
        for rawLine in text.split(whereSeparator: { $0 == "\n" || $0 == "\r" }) {
            let line = rawLine.trimmingCharacters(in: .whitespaces)
            if line.isEmpty || line.first == hash {
                continue
            }
            let parts = line.split(whereSeparator: { $0 == " " || $0 == "\t" }).map(String.init)
            guard let head = parts.first else { continue }
            let upper = head.uppercased()
            if upper == "TITLE" {
                continue
            }
            if upper == "LUT_1D_SIZE" {
                throw CubeParseError.unsupported
            }
            if upper == "LUT_3D_SIZE" {
                guard parts.count >= 2, let n = Int(parts[1]), n >= 2, n <= 256 else { throw CubeParseError.malformed }
                size = n
                values.reserveCapacity(n * n * n * 3)
                continue
            }
            if upper == "DOMAIN_MIN" {
                if parts.count >= 4, let a = Double(parts[1]), let b = Double(parts[2]), let c = Double(parts[3]) {
                    domainMin = SIMD3<Double>(a, b, c)
                }
                continue
            }
            if upper == "DOMAIN_MAX" {
                if parts.count >= 4, let a = Double(parts[1]), let b = Double(parts[2]), let c = Double(parts[3]) {
                    domainMax = SIMD3<Double>(a, b, c)
                }
                continue
            }
            if parts.count >= 3, let a = Float(parts[0]), let b = Float(parts[1]), let c = Float(parts[2]) {
                values.append(a)
                values.append(b)
                values.append(c)
            }
        }
        guard size >= 2, values.count >= size * size * size * 3 else {
            throw CubeParseError.malformed
        }
        if values.count > size * size * size * 3 {
            values = Array(values.prefix(size * size * size * 3))
        }
        return CubeTable(size: size, values: values, domainMin: domainMin, domainMax: domainMax)
    }
}

enum LUTStorage {
    static var directory: URL {
        let base = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
        let dir = base.appendingPathComponent("LUTs", isDirectory: true)
        if !FileManager.default.fileExists(atPath: dir.path) {
            try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        }
        return dir
    }

    static func importLUT(from source: URL, isLog: Bool) throws -> ImportedLUT {
        let accessing = source.startAccessingSecurityScopedResource()
        defer {
            if accessing {
                source.stopAccessingSecurityScopedResource()
            }
        }
        let table = try CubeFileParser.parse(url: source)
        _ = table
        let id = "lut-" + UUID().uuidString
        let fileName = id + ".cube"
        let destination = directory.appendingPathComponent(fileName)
        if FileManager.default.fileExists(atPath: destination.path) {
            try FileManager.default.removeItem(at: destination)
        }
        try FileManager.default.copyItem(at: source, to: destination)
        let name = source.deletingPathExtension().lastPathComponent
        return ImportedLUT(id: id, name: name, fileName: fileName, isLog: isLog)
    }

    static func table(for lut: ImportedLUT) -> CubeTable? {
        let url = directory.appendingPathComponent(lut.fileName)
        return try? CubeFileParser.parse(url: url)
    }

    static func delete(_ lut: ImportedLUT) {
        let url = directory.appendingPathComponent(lut.fileName)
        try? FileManager.default.removeItem(at: url)
    }
}

enum ColorMath {
    static func clamp01(_ v: Double) -> Double {
        min(max(v, 0), 1)
    }

    static func luma(_ c: SIMD3<Double>) -> Double {
        0.2126 * c.x + 0.7152 * c.y + 0.0722 * c.z
    }

    static func smoothstep(_ x: Double) -> Double {
        let t = clamp01(x)
        return t * t * (3 - 2 * t)
    }

    static func curve(_ points: [Double], _ x: Double) -> Double {
        guard points.count >= 2 else { return x }
        let n = points.count - 1
        let t = clamp01(x) * Double(n)
        let i = min(Int(t), n - 1)
        let f = t - Double(i)
        let p0 = points[max(i - 1, 0)]
        let p1 = points[i]
        let p2 = points[min(i + 1, n)]
        let p3 = points[min(i + 2, n)]
        let f2 = f * f
        let f3 = f2 * f
        let termA: Double = 2.0 * p1
        let termB: Double = (p2 - p0) * f
        let c1: Double = 2.0 * p0 - 5.0 * p1
        let c2: Double = 4.0 * p2 - p3
        let termC: Double = (c1 + c2) * f2
        let d1: Double = 3.0 * p1 - p0
        let d2: Double = p3 - 3.0 * p2
        let termD: Double = (d1 + d2) * f3
        let value: Double = 0.5 * (termA + termB + termC + termD)
        let lo = min(p1, p2)
        let hi = max(p1, p2)
        return min(max(value, lo), hi)
    }

    static func appleLogDecode(_ p: Double) -> Double {
        let r0 = -0.05641088
        let rt = 0.01
        let c = 47.28711236
        let beta = 0.00964052
        let gamma = 0.08550479
        let delta = 0.69336945
        let pt = c * (rt - r0) * (rt - r0)
        if p >= pt {
            return pow(2.0, (p - delta) / gamma) - beta
        }
        if p > 0 {
            return (p / c).squareRoot() + r0
        }
        return r0
    }

    static func srgbEncode(_ linear: Double) -> Double {
        let v = max(linear, 0)
        if v <= 0.0031308 {
            return 12.92 * v
        }
        return 1.055 * pow(v, 1.0 / 2.4) - 0.055
    }

    static func acesFilmic(_ x: Double) -> Double {
        let v = max(x, 0)
        let numerator = v * (2.51 * v + 0.03)
        let denominator = v * (2.43 * v + 0.59) + 0.14
        return clamp01(numerator / denominator)
    }

    static func appleLogToRec709(_ c: SIMD3<Double>) -> SIMD3<Double> {
        let r = appleLogDecode(c.x)
        let g = appleLogDecode(c.y)
        let b = appleLogDecode(c.z)
        let lr = 1.6605 * r - 0.5876 * g - 0.0728 * b
        let lg = -0.1246 * r + 1.1329 * g - 0.0083 * b
        let lb = -0.0182 * r - 0.1006 * g + 1.1187 * b
        let exposure = 0.8
        return SIMD3<Double>(
            srgbEncode(acesFilmic(lr * exposure)),
            srgbEncode(acesFilmic(lg * exposure)),
            srgbEncode(acesFilmic(lb * exposure))
        )
    }

    static func apply(_ recipe: LookRecipe, to input: SIMD3<Double>) -> SIMD3<Double> {
        var v = input
        if recipe.exposure != 0 {
            v *= pow(2.0, recipe.exposure / 2.2)
        }
        if recipe.warmth != 0 || recipe.tint != 0 {
            v.x *= 1 + recipe.warmth * 0.12 - recipe.tint * 0.02
            v.y *= 1 + recipe.tint * 0.07
            v.z *= 1 - recipe.warmth * 0.12 - recipe.tint * 0.02
        }
        let m = recipe.mixer
        if m.count == 9 {
            v = SIMD3<Double>(
                m[0] * v.x + m[1] * v.y + m[2] * v.z,
                m[3] * v.x + m[4] * v.y + m[5] * v.z,
                m[6] * v.x + m[7] * v.y + m[8] * v.z
            )
        }
        v = simd_clamp(v, SIMD3<Double>(repeating: 0), SIMD3<Double>(repeating: 1))
        if let curve = recipe.redCurve {
            v.x = ColorMath.curve(curve, v.x)
        }
        if let curve = recipe.greenCurve {
            v.y = ColorMath.curve(curve, v.y)
        }
        if let curve = recipe.blueCurve {
            v.z = ColorMath.curve(curve, v.z)
        }
        if let curve = recipe.lumaCurve {
            v.x = ColorMath.curve(curve, v.x)
            v.y = ColorMath.curve(curve, v.y)
            v.z = ColorMath.curve(curve, v.z)
        }
        if recipe.monochrome {
            let w = recipe.monoWeights
            let total = max(w.r + w.g + w.b, 0.001)
            let l = (w.r * v.x + w.g * v.y + w.b * v.z) / total
            v = SIMD3<Double>(repeating: l)
        }
        if recipe.contrast != 0 {
            v.x = v.x + recipe.contrast * (smoothstep(v.x) - v.x)
            v.y = v.y + recipe.contrast * (smoothstep(v.y) - v.y)
            v.z = v.z + recipe.contrast * (smoothstep(v.z) - v.z)
        }
        let l = luma(v)
        let shadowWeight = (1 - l) * (1 - l)
        let highlightWeight = l * l
        v.x += recipe.shadowTint.r * shadowWeight + recipe.highlightTint.r * highlightWeight
        v.y += recipe.shadowTint.g * shadowWeight + recipe.highlightTint.g * highlightWeight
        v.z += recipe.shadowTint.b * shadowWeight + recipe.highlightTint.b * highlightWeight
        if !recipe.monochrome {
            let l2 = luma(v)
            if recipe.saturation != 1 {
                v = SIMD3<Double>(repeating: l2) + (v - SIMD3<Double>(repeating: l2)) * recipe.saturation
            }
            if recipe.vibrance != 0 {
                let maxC = max(v.x, max(v.y, v.z))
                let minC = min(v.x, min(v.y, v.z))
                let sat = maxC - minC
                let boost = 1 + recipe.vibrance * (1 - min(sat * 2, 1))
                let l3 = luma(v)
                v = SIMD3<Double>(repeating: l3) + (v - SIMD3<Double>(repeating: l3)) * boost
            }
        }
        if recipe.fade != 0 || recipe.whitePoint != 1 {
            v = SIMD3<Double>(repeating: recipe.fade) + v * (recipe.whitePoint - recipe.fade)
        }
        return simd_clamp(v, SIMD3<Double>(repeating: 0), SIMD3<Double>(repeating: 1))
    }
}

final class LookCubeCache {
    static let shared = LookCubeCache()

    private var storage: [String: CubeLUT] = [:]
    private var tables: [String: CubeTable] = [:]
    private let lock = NSLock()
    private let dimension = 33

    func cube(for look: FilmLook, strength: Double, logInput: Bool) -> CubeLUT? {
        if look.isNone && !logInput {
            return nil
        }
        let rounded = (strength * 20).rounded() / 20
        let key = "\(look.id)|\(rounded)|\(logInput)"
        lock.lock()
        if let cached = storage[key] {
            lock.unlock()
            return cached
        }
        lock.unlock()
        var external: CubeTable?
        if let imported = look.importedLUT {
            external = table(for: imported)
            if external == nil {
                return nil
            }
        }
        let built = build(recipe: look.recipe, external: external, externalIsLog: look.importedLUT?.isLog ?? false, strength: rounded, logInput: logInput)
        lock.lock()
        if storage.count > 24 {
            storage.removeAll()
        }
        storage[key] = built
        lock.unlock()
        return built
    }

    private func table(for lut: ImportedLUT) -> CubeTable? {
        lock.lock()
        if let cached = tables[lut.id] {
            lock.unlock()
            return cached
        }
        lock.unlock()
        guard let loaded = LUTStorage.table(for: lut) else { return nil }
        lock.lock()
        tables[lut.id] = loaded
        lock.unlock()
        return loaded
    }

    private func build(recipe: LookRecipe?, external: CubeTable?, externalIsLog: Bool, strength: Double, logInput: Bool) -> CubeLUT {
        let n = dimension
        var floats = [Float](repeating: 0, count: n * n * n * 4)
        let step = 1.0 / Double(n - 1)
        var index = 0
        for b in 0..<n {
            for g in 0..<n {
                for r in 0..<n {
                    let input = SIMD3<Double>(Double(r) * step, Double(g) * step, Double(b) * step)
                    let base = logInput ? ColorMath.appleLogToRec709(input) : input
                    var output = base
                    if let external {
                        if externalIsLog && logInput {
                            output = external.sample(input)
                        } else {
                            output = external.sample(base)
                        }
                    }
                    if let recipe {
                        output = ColorMath.apply(recipe, to: output)
                    }
                    let mixed = base + (output - base) * strength
                    floats[index] = Float(ColorMath.clamp01(mixed.x))
                    floats[index + 1] = Float(ColorMath.clamp01(mixed.y))
                    floats[index + 2] = Float(ColorMath.clamp01(mixed.z))
                    floats[index + 3] = 1
                    index += 4
                }
            }
        }
        let data = floats.withUnsafeBufferPointer { Data(buffer: $0) }
        return CubeLUT(dimension: n, data: data)
    }
}
