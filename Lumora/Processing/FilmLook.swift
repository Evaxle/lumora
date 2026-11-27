import Foundation
import SwiftUI

struct RGBTriple: Hashable, Codable {
    var r: Double
    var g: Double
    var b: Double

    static let zero = RGBTriple(r: 0, g: 0, b: 0)
}

struct LookRecipe: Hashable {
    var exposure: Double = 0
    var contrast: Double = 0
    var saturation: Double = 1
    var vibrance: Double = 0
    var warmth: Double = 0
    var tint: Double = 0
    var fade: Double = 0
    var whitePoint: Double = 1
    var shadowTint: RGBTriple = .zero
    var highlightTint: RGBTriple = .zero
    var mixer: [Double] = [1, 0, 0, 0, 1, 0, 0, 0, 1]
    var redCurve: [Double]? = nil
    var greenCurve: [Double]? = nil
    var blueCurve: [Double]? = nil
    var lumaCurve: [Double]? = nil
    var monochrome: Bool = false
    var monoWeights: RGBTriple = RGBTriple(r: 0.3, g: 0.59, b: 0.11)
}

enum LookFamily: String, CaseIterable, Identifiable {
    case natural
    case colorNegative
    case slide
    case cinema
    case creative
    case mono
    case custom

    var id: String { rawValue }

    var title: String {
        switch self {
        case .natural: return "Natural"
        case .colorNegative: return "Color Negative"
        case .slide: return "Slide"
        case .cinema: return "Cinema"
        case .creative: return "Creative"
        case .mono: return "Black & White"
        case .custom: return "Imported LUTs"
        }
    }
}

struct FilmLook: Identifiable, Hashable {
    let id: String
    let name: String
    let code: String
    let subtitle: String
    let family: LookFamily
    let canister: RGBTriple
    let recipe: LookRecipe?
    var suggestedGrain: Double = 0
    var suggestedHalation: Double = 0
    var suggestedVignette: Double = 0
    var suggestedBloom: Double = 0
    var importedLUT: ImportedLUT? = nil

    var isNone: Bool { recipe == nil && importedLUT == nil }

    var canisterColor: Color {
        Color(red: canister.r, green: canister.g, blue: canister.b)
    }

    static let natural = FilmLook(id: "none", name: "Natural", code: "STD", subtitle: "No look applied", family: .natural, canister: RGBTriple(r: 0.55, g: 0.57, b: 0.6), recipe: nil)
}

enum LookLibrary {
    static let all: [FilmLook] = buildAll()

    static func look(id: String, imported: [ImportedLUT]) -> FilmLook {
        if let found = all.first(where: { $0.id == id }) {
            return found
        }
        if let lut = imported.first(where: { $0.id == id }) {
            return FilmLook(id: lut.id, name: lut.name, code: "LUT", subtitle: lut.isLog ? "Imported Log LUT" : "Imported LUT", family: .custom, canister: RGBTriple(r: 0.3, g: 0.3, b: 0.35), recipe: nil, importedLUT: lut)
        }
        return .natural
    }

    static func looks(including imported: [ImportedLUT]) -> [FilmLook] {
        all + imported.map { lut in
            FilmLook(id: lut.id, name: lut.name, code: "LUT", subtitle: lut.isLog ? "Imported Log LUT" : "Imported LUT", family: .custom, canister: RGBTriple(r: 0.3, g: 0.3, b: 0.35), recipe: nil, importedLUT: lut)
        }
    }

    private static func buildAll() -> [FilmLook] {
        var list: [FilmLook] = [.natural]

        var r = LookRecipe()
        r.warmth = -0.14
        r.contrast = 0.12
        r.saturation = 0.9
        r.fade = 0.025
        r.shadowTint = RGBTriple(r: -0.01, g: 0.008, b: 0.03)
        r.highlightTint = RGBTriple(r: 0.012, g: 0.004, b: -0.01)
        r.blueCurve = [0.02, 0.27, 0.52, 0.76, 0.98]
        r.greenCurve = [0.01, 0.255, 0.505, 0.755, 0.99]
        list.append(FilmLook(id: "fuji160c", name: "F 160C", code: "160C", subtitle: "Cool pro negative, clean skies", family: .colorNegative, canister: RGBTriple(r: 0.16, g: 0.55, b: 0.42), recipe: r, suggestedGrain: 0.18, suggestedHalation: 0.08))

        r = LookRecipe()
        r.warmth = 0.28
        r.contrast = 0.22
        r.saturation = 1.08
        r.fade = 0.02
        r.highlightTint = RGBTriple(r: 0.03, g: 0.018, b: -0.035)
        r.redCurve = [0.0, 0.27, 0.53, 0.78, 1.0]
        r.blueCurve = [0.03, 0.23, 0.47, 0.72, 0.95]
        list.append(FilmLook(id: "gold200", name: "G 200", code: "200", subtitle: "Golden, nostalgic warmth", family: .colorNegative, canister: RGBTriple(r: 0.95, g: 0.72, b: 0.12), recipe: r, suggestedGrain: 0.25, suggestedHalation: 0.12))

        r = LookRecipe()
        r.warmth = 0.1
        r.contrast = 0.04
        r.saturation = 0.88
        r.fade = 0.03
        r.redCurve = [0.01, 0.26, 0.52, 0.77, 0.99]
        r.shadowTint = RGBTriple(r: 0.0, g: 0.006, b: 0.012)
        r.highlightTint = RGBTriple(r: 0.015, g: 0.008, b: 0.0)
        list.append(FilmLook(id: "pro400", name: "P 400", code: "400", subtitle: "Soft portrait negative", family: .colorNegative, canister: RGBTriple(r: 0.92, g: 0.85, b: 0.72), recipe: r, suggestedGrain: 0.2))

        r = LookRecipe()
        r.warmth = 0.18
        r.contrast = 0.14
        r.saturation = 1.05
        r.fade = 0.03
        r.highlightTint = RGBTriple(r: 0.02, g: 0.01, b: -0.01)
        r.shadowTint = RGBTriple(r: 0.01, g: 0.0, b: 0.02)
        list.append(FilmLook(id: "pro800", name: "P 800", code: "800", subtitle: "Rich low-light negative", family: .colorNegative, canister: RGBTriple(r: 0.85, g: 0.55, b: 0.2), recipe: r, suggestedGrain: 0.35, suggestedHalation: 0.1))

        r = LookRecipe()
        r.warmth = -0.04
        r.contrast = 0.3
        r.saturation = 1.18
        r.vibrance = 0.2
        r.redCurve = [0.0, 0.24, 0.52, 0.8, 1.0]
        list.append(FilmLook(id: "ektar100", name: "E 100", code: "E100", subtitle: "Ultra vivid, fine grain", family: .colorNegative, canister: RGBTriple(r: 0.9, g: 0.25, b: 0.12), recipe: r, suggestedGrain: 0.08))

        r = LookRecipe()
        r.contrast = 0.42
        r.saturation = 1.32
        r.vibrance = 0.25
        r.warmth = 0.03
        r.mixer = [1.06, -0.03, -0.03, -0.04, 1.1, -0.06, -0.02, -0.05, 1.07]
        r.lumaCurve = [0.0, 0.22, 0.5, 0.79, 1.0]
        list.append(FilmLook(id: "velvia50", name: "V 50", code: "V50", subtitle: "Vivid slide, deep greens", family: .slide, canister: RGBTriple(r: 0.12, g: 0.45, b: 0.2), recipe: r, suggestedGrain: 0.05, suggestedVignette: 0.15))

        r = LookRecipe()
        r.contrast = 0.3
        r.saturation = 1.1
        r.warmth = -0.12
        r.shadowTint = RGBTriple(r: -0.01, g: 0.0, b: 0.02)
        list.append(FilmLook(id: "ektachrome", name: "E 100D", code: "100D", subtitle: "Clean cool slide", family: .slide, canister: RGBTriple(r: 0.2, g: 0.35, b: 0.8), recipe: r, suggestedGrain: 0.06))

        r = LookRecipe()
        r.contrast = 0.36
        r.saturation = 1.12
        r.warmth = 0.14
        r.mixer = [1.08, -0.05, -0.03, -0.02, 1.0, 0.02, -0.04, 0.04, 1.0]
        r.blueCurve = [0.0, 0.22, 0.48, 0.76, 0.97]
        list.append(FilmLook(id: "kodachrome", name: "K 64", code: "K64", subtitle: "Iconic reds and deep blues", family: .slide, canister: RGBTriple(r: 0.85, g: 0.7, b: 0.1), recipe: r, suggestedGrain: 0.1, suggestedVignette: 0.12))

        r = LookRecipe()
        r.warmth = -0.06
        r.contrast = 0.2
        r.saturation = 0.95
        r.shadowTint = RGBTriple(r: -0.02, g: 0.01, b: 0.035)
        r.highlightTint = RGBTriple(r: 0.035, g: 0.015, b: -0.02)
        r.fade = 0.02
        list.append(FilmLook(id: "cine500t", name: "C 500T", code: "500T", subtitle: "Tungsten motion picture", family: .cinema, canister: RGBTriple(r: 0.75, g: 0.2, b: 0.15), recipe: r, suggestedGrain: 0.3, suggestedHalation: 0.3))

        r = LookRecipe()
        r.warmth = -0.3
        r.contrast = 0.22
        r.saturation = 1.05
        r.shadowTint = RGBTriple(r: -0.01, g: 0.015, b: 0.04)
        r.highlightTint = RGBTriple(r: 0.03, g: 0.0, b: -0.01)
        list.append(FilmLook(id: "cine800t", name: "C 800T", code: "800T", subtitle: "Night neon with red halation", family: .cinema, canister: RGBTriple(r: 0.2, g: 0.25, b: 0.55), recipe: r, suggestedGrain: 0.35, suggestedHalation: 0.55))

        r = LookRecipe()
        r.contrast = 0.05
        r.saturation = 0.9
        r.warmth = 0.06
        r.fade = 0.035
        list.append(FilmLook(id: "cine250d", name: "C 250D", code: "250D", subtitle: "Daylight cine, gentle roll-off", family: .cinema, canister: RGBTriple(r: 0.55, g: 0.4, b: 0.3), recipe: r, suggestedGrain: 0.2, suggestedHalation: 0.15))

        r = LookRecipe()
        r.contrast = -0.18
        r.saturation = 0.72
        r.fade = 0.04
        r.shadowTint = RGBTriple(r: 0.0, g: 0.01, b: 0.02)
        list.append(FilmLook(id: "eterna", name: "Eterna", code: "ETR", subtitle: "Flat cinematic palette", family: .cinema, canister: RGBTriple(r: 0.3, g: 0.4, b: 0.42), recipe: r, suggestedGrain: 0.12))

        r = LookRecipe()
        r.contrast = 0.32
        r.saturation = 1.08
        r.shadowTint = RGBTriple(r: -0.03, g: 0.02, b: 0.05)
        r.highlightTint = RGBTriple(r: 0.05, g: 0.02, b: -0.04)
        list.append(FilmLook(id: "blockbuster", name: "Blockbuster", code: "T&O", subtitle: "Teal shadows, orange skin", family: .cinema, canister: RGBTriple(r: 0.1, g: 0.5, b: 0.55), recipe: r, suggestedVignette: 0.2))

        r = LookRecipe()
        r.contrast = 0.5
        r.saturation = 0.45
        r.fade = 0.0
        list.append(FilmLook(id: "bleach", name: "Bleach Bypass", code: "BB", subtitle: "Silver-retained grit", family: .cinema, canister: RGBTriple(r: 0.55, g: 0.55, b: 0.5), recipe: r, suggestedGrain: 0.3, suggestedVignette: 0.2))

        r = LookRecipe()
        r.contrast = 0.3
        r.saturation = 0.72
        r.shadowTint = RGBTriple(r: -0.01, g: 0.0, b: 0.025)
        r.mixer = [0.94, 0.04, 0.02, 0.02, 0.98, 0.0, 0.0, 0.02, 0.98]
        list.append(FilmLook(id: "chrome", name: "Chrome", code: "CC", subtitle: "Muted documentary tones", family: .creative, canister: RGBTriple(r: 0.4, g: 0.42, b: 0.44), recipe: r, suggestedGrain: 0.15))

        r = LookRecipe()
        r.contrast = 0.38
        r.saturation = 0.82
        r.shadowTint = RGBTriple(r: -0.015, g: 0.015, b: 0.03)
        r.highlightTint = RGBTriple(r: 0.025, g: 0.015, b: -0.02)
        list.append(FilmLook(id: "classicneg", name: "Classic Neg", code: "CN", subtitle: "Hard shadows, nostalgic color", family: .colorNegative, canister: RGBTriple(r: 0.25, g: 0.5, b: 0.3), recipe: r, suggestedGrain: 0.2))

        r = LookRecipe()
        r.contrast = -0.12
        r.saturation = 0.85
        r.warmth = 0.12
        r.fade = 0.08
        r.shadowTint = RGBTriple(r: -0.01, g: 0.025, b: 0.01)
        r.highlightTint = RGBTriple(r: 0.03, g: 0.02, b: -0.02)
        list.append(FilmLook(id: "instant", name: "Instant", code: "INS", subtitle: "Faded instant print", family: .creative, canister: RGBTriple(r: 0.95, g: 0.95, b: 0.92), recipe: r, suggestedGrain: 0.15, suggestedVignette: 0.3))

        r = LookRecipe()
        r.contrast = 0.25
        r.saturation = 1.2
        r.tint = -0.25
        r.warmth = 0.1
        r.fade = 0.03
        list.append(FilmLook(id: "disposable", name: "Disposable", code: "QS", subtitle: "Point-and-shoot party flash", family: .creative, canister: RGBTriple(r: 0.2, g: 0.6, b: 0.3), recipe: r, suggestedGrain: 0.4, suggestedVignette: 0.4))

        r = LookRecipe()
        r.contrast = 0.45
        r.saturation = 1.3
        r.redCurve = [0.0, 0.3, 0.6, 0.85, 1.0]
        r.greenCurve = [0.04, 0.3, 0.55, 0.8, 1.0]
        r.blueCurve = [0.12, 0.25, 0.45, 0.62, 0.8]
        list.append(FilmLook(id: "xpro", name: "X-Pro", code: "XP", subtitle: "Cross-processed slide", family: .creative, canister: RGBTriple(r: 0.75, g: 0.85, b: 0.2), recipe: r, suggestedGrain: 0.2, suggestedVignette: 0.35))

        r = LookRecipe()
        r.contrast = 0.35
        r.saturation = 1.35
        r.vibrance = 0.2
        list.append(FilmLook(id: "lomo", name: "Lomo", code: "LC", subtitle: "Saturated toy-camera punch", family: .creative, canister: RGBTriple(r: 0.85, g: 0.15, b: 0.45), recipe: r, suggestedGrain: 0.25, suggestedVignette: 0.55))

        r = LookRecipe()
        r.contrast = -0.05
        r.saturation = 0.8
        r.warmth = -0.2
        r.fade = 0.05
        r.exposure = 0.15
        list.append(FilmLook(id: "nordic", name: "Nordic", code: "NRD", subtitle: "Airy cool minimalism", family: .creative, canister: RGBTriple(r: 0.75, g: 0.85, b: 0.92), recipe: r, suggestedGrain: 0.08))

        r = LookRecipe()
        r.contrast = 0.1
        r.saturation = 1.05
        r.warmth = 0.4
        r.highlightTint = RGBTriple(r: 0.04, g: 0.02, b: -0.03)
        r.fade = 0.02
        list.append(FilmLook(id: "golden", name: "Golden Hour", code: "GH", subtitle: "Sunset warmth everywhere", family: .creative, canister: RGBTriple(r: 1.0, g: 0.6, b: 0.2), recipe: r, suggestedBloom: 0.2))

        r = LookRecipe()
        r.monochrome = true
        r.contrast = 0.35
        r.monoWeights = RGBTriple(r: 0.33, g: 0.55, b: 0.12)
        list.append(FilmLook(id: "mono400", name: "Mono 400", code: "TX", subtitle: "Classic street black & white", family: .mono, canister: RGBTriple(r: 0.95, g: 0.85, b: 0.2), recipe: r, suggestedGrain: 0.4))

        r = LookRecipe()
        r.monochrome = true
        r.contrast = 0.15
        r.monoWeights = RGBTriple(r: 0.28, g: 0.6, b: 0.12)
        list.append(FilmLook(id: "mono100", name: "Mono 100", code: "TM", subtitle: "Smooth fine-grain tonality", family: .mono, canister: RGBTriple(r: 0.85, g: 0.85, b: 0.85), recipe: r, suggestedGrain: 0.1))

        r = LookRecipe()
        r.monochrome = true
        r.contrast = 0.55
        r.fade = 0.02
        r.monoWeights = RGBTriple(r: 0.35, g: 0.5, b: 0.15)
        list.append(FilmLook(id: "mono3200", name: "Mono 3200", code: "P3", subtitle: "Pushed, gritty, high contrast", family: .mono, canister: RGBTriple(r: 0.2, g: 0.2, b: 0.22), recipe: r, suggestedGrain: 0.7, suggestedVignette: 0.25))

        r = LookRecipe()
        r.monochrome = true
        r.contrast = 0.6
        r.monoWeights = RGBTriple(r: 0.62, g: 0.33, b: 0.05)
        list.append(FilmLook(id: "noir", name: "Noir", code: "NR", subtitle: "Red-filtered drama", family: .mono, canister: RGBTriple(r: 0.1, g: 0.1, b: 0.1), recipe: r, suggestedGrain: 0.3, suggestedVignette: 0.45))

        r = LookRecipe()
        r.monochrome = true
        r.contrast = 0.15
        r.fade = 0.04
        r.highlightTint = RGBTriple(r: 0.06, g: 0.025, b: -0.04)
        r.shadowTint = RGBTriple(r: 0.04, g: 0.015, b: -0.02)
        list.append(FilmLook(id: "sepia", name: "Sepia", code: "SP", subtitle: "Toned vintage print", family: .mono, canister: RGBTriple(r: 0.6, g: 0.4, b: 0.25), recipe: r, suggestedGrain: 0.2, suggestedVignette: 0.35))

        return list
    }
}
