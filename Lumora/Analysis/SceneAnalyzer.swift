import CoreImage
import Foundation
import ImageIO
import Vision

enum SceneCategory: String {
    case landscape
    case cityscape
    case architecture
    case portrait
    case group
    case food
    case pet
    case nature
    case flowers
    case sunset
    case night
    case beach
    case snow
    case interior
    case document
    case generic

    var title: String {
        switch self {
        case .landscape: return "outdoor landscape"
        case .cityscape: return "cityscape"
        case .architecture: return "architecture"
        case .portrait: return "portrait"
        case .group: return "group portrait"
        case .food: return "food close-up"
        case .pet: return "pet portrait"
        case .nature: return "nature scene"
        case .flowers: return "floral detail"
        case .sunset: return "sunset scene"
        case .night: return "night scene"
        case .beach: return "beach scene"
        case .snow: return "snow scene"
        case .interior: return "interior"
        case .document: return "document"
        case .generic: return "scene"
        }
    }
}

struct SceneInsight: Equatable {
    var labels: [String]
    var category: SceneCategory
    var subjectRect: CGRect?
    var faceRects: [CGRect]
    var horizonDegrees: Double?
    var brightnessWord: String
    var look: FilmLook
    var headline: String
    var lookReason: String
    var compositionRule: String
    var compositionDetail: String
    var suggestedZoomRelative: CGFloat
    var thirdsTarget: CGPoint

    static func == (lhs: SceneInsight, rhs: SceneInsight) -> Bool {
        lhs.headline == rhs.headline && lhs.subjectRect == rhs.subjectRect && lhs.look.id == rhs.look.id
    }
}

final class SceneAnalyzer {
    private var sequenceHandler = VNSequenceRequestHandler()
    private var trackRequest: VNTrackObjectRequest?

    func analyze(buffer: CVPixelBuffer, orientation: CGImagePropertyOrientation, sceneEV: Double) -> SceneInsight {
        let classify = VNClassifyImageRequest()
        let saliency = VNGenerateAttentionBasedSaliencyImageRequest()
        let horizon = VNDetectHorizonRequest()
        let faces = VNDetectFaceRectanglesRequest()
        let handler = VNImageRequestHandler(cvPixelBuffer: buffer, orientation: orientation, options: [:])
        try? handler.perform([classify, saliency, horizon, faces])

        let observations = (classify.results ?? []).filter { $0.confidence > 0.12 }.sorted { $0.confidence > $1.confidence }
        let labels = observations.prefix(12).map { $0.identifier.lowercased() }

        var subject: CGRect?
        if let salient = saliency.results?.first?.salientObjects, !salient.isEmpty {
            let sorted = salient.sorted { ($0.boundingBox.width * $0.boundingBox.height * CGFloat($0.confidence)) > ($1.boundingBox.width * $1.boundingBox.height * CGFloat($1.confidence)) }
            var union = sorted[0].boundingBox
            if sorted.count > 1 {
                union = union.union(sorted[1].boundingBox)
            }
            subject = SceneAnalyzer.topLeft(union)
        }
        let faceRects = (faces.results ?? []).map { SceneAnalyzer.topLeft($0.boundingBox) }
        if let largestFace = faceRects.max(by: { $0.width * $0.height < $1.width * $1.height }) {
            let expanded = largestFace.insetBy(dx: -largestFace.width * 0.8, dy: -largestFace.height * 0.9)
            subject = expanded.offsetBy(dx: 0, dy: largestFace.height * 0.6).intersection(CGRect(x: 0, y: 0, width: 1, height: 1))
        }
        var horizonDegrees: Double?
        if let angle = horizon.results?.first?.angle {
            horizonDegrees = Double(angle) * 180 / Double.pi
        }

        let category = SceneAnalyzer.category(labels: labels, faces: faceRects, ev: sceneEV)
        let brightness: String
        if sceneEV >= 12 {
            brightness = "Bright"
        } else if sceneEV >= 8 {
            brightness = "Soft-lit"
        } else if sceneEV >= 5 {
            brightness = "Dim"
        } else {
            brightness = "Low-light"
        }
        let has: (String) -> Bool = { key in labels.contains { $0.contains(key) } }
        let (lookID, reason) = SceneAnalyzer.recommendation(category: category, ev: sceneEV, has: has)
        let look = LookLibrary.look(id: lookID, imported: [])
        let headline: String
        switch category {
        case .portrait, .group, .pet, .food, .document:
            headline = "\(brightness) \(category.title)"
        default:
            headline = "\(brightness) \(category.title)"
        }

        var zoomRelative: CGFloat = 1
        var target = CGPoint(x: 0.5, y: 0.5)
        if let subject {
            let size = max(subject.width, subject.height)
            let desired: CGFloat
            switch category {
            case .portrait, .pet: desired = 0.62
            case .food, .flowers: desired = 0.75
            case .landscape, .beach, .snow, .nature, .sunset: desired = 0.7
            default: desired = 0.66
            }
            zoomRelative = min(max(desired / max(size, 0.05), 1), 4)
            if zoomRelative < 1.15 {
                zoomRelative = 1
            }
            let center = CGPoint(x: subject.midX, y: subject.midY)
            if size > 0.62 || category == .architecture && abs(center.x - 0.5) < 0.12 {
                target = CGPoint(x: 0.5, y: category == .portrait ? 0.42 : 0.5)
            } else {
                let points = [CGPoint(x: 1.0 / 3, y: 1.0 / 3), CGPoint(x: 2.0 / 3, y: 1.0 / 3), CGPoint(x: 1.0 / 3, y: 2.0 / 3), CGPoint(x: 2.0 / 3, y: 2.0 / 3)]
                target = points.min(by: { hypot($0.x - center.x, $0.y - center.y) < hypot($1.x - center.x, $1.y - center.y) }) ?? target
            }
        }
        let (rule, detail) = SceneAnalyzer.composition(category: category, has: has, horizon: horizonDegrees, centered: target == CGPoint(x: 0.5, y: 0.5))
        return SceneInsight(labels: Array(labels), category: category, subjectRect: subject, faceRects: faceRects, horizonDegrees: horizonDegrees, brightnessWord: brightness, look: look, headline: headline, lookReason: reason, compositionRule: rule, compositionDetail: detail, suggestedZoomRelative: zoomRelative, thirdsTarget: target)
    }

    static func topLeft(_ rect: CGRect) -> CGRect {
        CGRect(x: rect.minX, y: 1 - rect.maxY, width: rect.width, height: rect.height)
    }

    static func bottomLeft(_ rect: CGRect) -> CGRect {
        CGRect(x: rect.minX, y: 1 - rect.maxY, width: rect.width, height: rect.height)
    }

    static func category(labels: [String], faces: [CGRect], ev: Double) -> SceneCategory {
        let has: (String) -> Bool = { key in labels.contains { $0.contains(key) } }
        let faceArea = faces.map { $0.width * $0.height }.max() ?? 0
        if faces.count >= 2 && faceArea > 0.005 { return .group }
        if faces.count == 1 && faceArea > 0.01 { return .portrait }
        if has("document") || has("text") || has("receipt") { return .document }
        if has("food") || has("dish") || has("meal") || has("dessert") || has("drink") || has("baked") || has("fruit") { return .food }
        if has("dog") || has("cat") || has("animal") || has("bird") || has("pet") || has("mammal") { return .pet }
        if has("sunset") || has("sunrise") || has("dusk") { return .sunset }
        if ev < 5 || has("night") || has("fireworks") { return .night }
        if has("snow") || has("ice") || has("ski") { return .snow }
        if has("beach") || has("sand") || has("shore") || has("coast") { return .beach }
        if has("flower") || has("blossom") || has("petal") { return .flowers }
        if has("skyscraper") || has("cityscape") || has("street") || has("city") || has("urban") { return .cityscape }
        if has("building") || has("structure") || has("architecture") || has("temple") || has("church") || has("tower") || has("bridge") || has("house") || has("pagoda") {
            if has("sky") || has("water") || has("lake") || has("outdoor") {
                return .landscape
            }
            return .architecture
        }
        if has("forest") || has("tree") || has("plant") || has("grass") || has("garden") || has("foliage") || has("leaf") { return .nature }
        if has("sky") || has("water") || has("lake") || has("mountain") || has("landscape") || has("outdoor") || has("field") || has("hill") || has("sea") || has("ocean") || has("river") { return .landscape }
        if has("interior") || has("room") || has("indoor") || has("furniture") || has("kitchen") || has("office") { return .interior }
        return .generic
    }

    static func recommendation(category: SceneCategory, ev: Double, has: (String) -> Bool) -> (String, String) {
        switch category {
        case .landscape:
            if ev < 9 {
                return ("cine250d", "Gentle cine roll-off keeps soft light calm and natural")
            }
            if has("water") || has("lake") || has("sea") || has("sky") {
                return ("fuji160c", "Cool tones enhance the blue sky and water clarity")
            }
            return ("velvia50", "Rich slide color makes the landscape pop")
        case .cityscape:
            return ev < 8 ? ("cine800t", "Tungsten balance and halation make city lights glow") : ("classicneg", "Hard shadows and nostalgic color suit city scenes")
        case .architecture:
            return ("chrome", "Muted documentary tones emphasize form and texture")
        case .portrait:
            return ("pro400", "Soft contrast keeps skin tones natural and flattering")
        case .group:
            return ("pro400", "Even, forgiving color flatters every skin tone")
        case .food:
            return ("ektar100", "Vivid color makes the dish look fresh and appetizing")
        case .pet:
            return ("gold200", "Warm tones bring out fur texture and character")
        case .nature:
            return ("velvia50", "Rich greens and deep saturation for foliage")
        case .flowers:
            return ("kodachrome", "Deep reds and blues give petals a classic glow")
        case .sunset:
            return ("gold200", "Golden warmth amplifies the sunset glow")
        case .night:
            return ("cine800t", "Tungsten film tames artificial light with glowing halation")
        case .beach:
            return ("nordic", "Airy pastel tones keep sand and sea luminous")
        case .snow:
            return ("nordic", "Clean whites and cool shadows for crisp snow")
        case .interior:
            return ("pro800", "Warm low-light negative flatters indoor light")
        case .document:
            return ("none", "Neutral color keeps text accurate and legible")
        case .generic:
            return ("classicneg", "Nostalgic negative color adds character")
        }
    }

    static func composition(category: SceneCategory, has: (String) -> Bool, horizon: Double?, centered: Bool) -> (String, String) {
        if let horizon, abs(horizon) > 1.5, category == .landscape || category == .beach || category == .sunset {
            return ("Level horizon", String(format: "The horizon is tilted %.1f°, keep it level for a calmer frame", abs(horizon)))
        }
        switch category {
        case .landscape:
            if has("building") || has("structure") || has("temple") || has("tower") || has("pagoda") {
                return ("Rule of thirds", "Balances architecture and sky for harmonious composition")
            }
            return ("Rule of thirds", "Place the horizon on a third line to balance land and sky")
        case .architecture:
            return centered ? ("Center symmetry", "Align the structure on the center line for strong symmetry") : ("Leading lines", "Let the building lines guide the eye to the subject")
        case .portrait:
            return ("Eye line", "Keep the eyes near the upper third with room to breathe")
        case .group:
            return ("Balanced group", "Center the group and leave even space at the edges")
        case .food:
            return ("Fill the frame", "Get close and let the dish fill most of the frame")
        case .pet:
            return ("Eye level", "Shoot from the pet's eye level and focus on the eyes")
        case .flowers, .nature:
            return ("Rule of thirds", "Offset the subject on a third point against a clean background")
        case .sunset:
            return ("Low horizon", "Keep the horizon low to give the sky more space")
        case .night:
            return ("Stable frame", "Brace the phone and keep bright lights off the edges")
        case .cityscape:
            return ("Leading lines", "Use streets and edges to lead into the scene")
        case .beach, .snow:
            return ("Negative space", "Embrace open space to emphasize scale")
        case .interior:
            return ("Vertical lines", "Keep verticals straight for a clean interior shot")
        case .document:
            return ("Flat and square", "Hold the camera parallel to the page")
        case .generic:
            return centered ? ("Centered subject", "A centered subject gives a bold, direct frame") : ("Rule of thirds", "Place the subject on an intersection for balance")
        }
    }

    func startTracking(normalizedTopLeft point: CGPoint) {
        let size: CGFloat = 0.1
        let box = CGRect(x: point.x - size / 2, y: 1 - point.y - size / 2, width: size, height: size).intersection(CGRect(x: 0, y: 0, width: 1, height: 1))
        let observation = VNDetectedObjectObservation(boundingBox: box)
        let request = VNTrackObjectRequest(detectedObjectObservation: observation)
        request.trackingLevel = .accurate
        trackRequest = request
        sequenceHandler = VNSequenceRequestHandler()
    }

    func stopTracking() {
        trackRequest = nil
    }

    func track(buffer: CVPixelBuffer, orientation: CGImagePropertyOrientation) -> CGPoint? {
        guard let request = trackRequest else { return nil }
        do {
            try sequenceHandler.perform([request], on: buffer, orientation: orientation)
        } catch {
            return nil
        }
        guard let observation = request.results?.first as? VNDetectedObjectObservation else { return nil }
        guard observation.confidence > 0.2 else { return nil }
        request.inputObservation = observation
        let box = observation.boundingBox
        return CGPoint(x: box.midX, y: 1 - box.midY)
    }
}
