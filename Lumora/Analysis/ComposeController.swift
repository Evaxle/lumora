import Combine
import CoreGraphics
import Foundation
import ImageIO
import QuartzCore

enum ComposeStage: Equatable {
    case off
    case analyzing
    case aiming
    case framing
    case ready
}

final class ComposeController: ObservableObject {
    @Published private(set) var stage: ComposeStage = .off
    @Published var ringPoint: CGPoint? = nil
    @Published var insight: SceneInsight? = nil
    @Published var targetDisplayZoom: CGFloat? = nil
    @Published var showQualityTips = false
    @Published var qualityTips: [String] = []
    @Published var cardVisible = true
    @Published var previousLookID: String? = nil

    var sceneEVProvider: (() -> Double)?
    var currentZoomProvider: (() -> CGFloat)?
    var maxZoomProvider: (() -> CGFloat)?
    var applyZoom: ((CGFloat) -> Void)?
    var applyLook: ((FilmLook) -> String?)?
    var revertLook: ((String) -> Void)?

    private let analyzer = SceneAnalyzer()
    private let busy = AtomicFlag()
    private let workQueue = DispatchQueue(label: "lumora.compose", qos: .userInitiated)
    private let lock = NSLock()
    private var stageCopy: ComposeStage = .off
    private var analysisStart: CFTimeInterval = 0
    private var lastTrack: CFTimeInterval = 0
    private var lostFrames = 0
    private var alignedFrames = 0

    var isActive: Bool { stage != .off }

    private func setStage(_ newStage: ComposeStage) {
        lock.lock()
        stageCopy = newStage
        if newStage == .analyzing {
            analysisStart = CACurrentMediaTime()
        }
        lock.unlock()
        stage = newStage
    }

    private func readStage() -> (ComposeStage, CFTimeInterval) {
        lock.lock()
        defer { lock.unlock() }
        return (stageCopy, analysisStart)
    }

    func start() {
        insight = nil
        ringPoint = nil
        targetDisplayZoom = nil
        cardVisible = true
        alignedFrames = 0
        lostFrames = 0
        analyzer.stopTracking()
        setStage(.analyzing)
    }

    func stop() {
        analyzer.stopTracking()
        ringPoint = nil
        insight = nil
        targetDisplayZoom = nil
        setStage(.off)
    }

    func toggle() {
        if isActive {
            stop()
        } else {
            start()
        }
    }

    func zoomInMore() {
        guard let target = targetDisplayZoom else { return }
        applyZoom?(target)
        Haptics.tap()
    }

    func skipToReady() {
        analyzer.stopTracking()
        ringPoint = nil
        finishFraming()
    }

    func undoLook() {
        if let previous = previousLookID {
            revertLook?(previous)
            previousLookID = nil
        }
    }

    func reapplyLook() {
        guard let insight else { return }
        let previous = applyLook?(insight.look)
        if previousLookID == nil {
            previousLookID = previous
        }
    }

    func handle(buffer: CVPixelBuffer, orientation: CGImagePropertyOrientation) {
        let (current, started) = readStage()
        switch current {
        case .off, .ready:
            return
        case .framing:
            DispatchQueue.main.async { [weak self] in
                self?.checkFramingProgress()
            }
        case .analyzing:
            guard CACurrentMediaTime() - started > 1.4 else { return }
            guard busy.trySet() else { return }
            let ev = sceneEVProvider?() ?? 10
            workQueue.async { [weak self] in
                guard let self else { return }
                let result = self.analyzer.analyze(buffer: buffer, orientation: orientation, sceneEV: ev)
                DispatchQueue.main.async {
                    self.busy.clear()
                    self.didAnalyze(result)
                }
            }
        case .aiming:
            let now = CACurrentMediaTime()
            guard now - lastTrack > 1.0 / 24.0 else { return }
            guard busy.trySet() else { return }
            lastTrack = now
            workQueue.async { [weak self] in
                guard let self else { return }
                let point = self.analyzer.track(buffer: buffer, orientation: orientation)
                DispatchQueue.main.async {
                    self.busy.clear()
                    self.didTrack(point)
                }
            }
        }
    }

    private func didAnalyze(_ result: SceneInsight) {
        guard stage == .analyzing else { return }
        insight = result
        Haptics.tap()
        let currentZoom = currentZoomProvider?() ?? 1
        let maxZoom = maxZoomProvider?() ?? 10
        var relative = result.suggestedZoomRelative
        if currentZoom * relative > maxZoom {
            relative = max(maxZoom / max(currentZoom, 0.01), 1)
        }
        if relative > 1.1 {
            targetDisplayZoom = currentZoom * relative
        } else {
            targetDisplayZoom = nil
        }
        guard let subject = result.subjectRect else {
            finishFraming()
            return
        }
        let s = CGPoint(x: subject.midX, y: subject.midY)
        let t = result.thirdsTarget
        let z = max(relative, 1)
        let p = CGPoint(x: 0.5 + (t.x - 0.5) / z, y: 0.5 + (t.y - 0.5) / z)
        var r = CGPoint(x: s.x - p.x + 0.5, y: s.y - p.y + 0.5)
        r.x = min(max(r.x, 0.08), 0.92)
        r.y = min(max(r.y, 0.1), 0.9)
        if hypot(r.x - 0.5, r.y - 0.5) < 0.05 {
            ringPoint = nil
            beginFraming()
            return
        }
        ringPoint = r
        analyzer.startTracking(normalizedTopLeft: r)
        alignedFrames = 0
        lostFrames = 0
        setStage(.aiming)
    }

    private func didTrack(_ point: CGPoint?) {
        guard stage == .aiming else { return }
        guard let point else {
            lostFrames += 1
            if lostFrames > 30 {
                analyzer.stopTracking()
                ringPoint = nil
                beginFraming()
            }
            return
        }
        lostFrames = 0
        ringPoint = point
        let distance = hypot(point.x - 0.5, point.y - 0.5)
        if distance < 0.045 {
            alignedFrames += 1
            if alignedFrames >= 4 {
                analyzer.stopTracking()
                Haptics.success()
                ringPoint = nil
                beginFraming()
            }
        } else {
            alignedFrames = 0
        }
    }

    private func beginFraming() {
        if targetDisplayZoom != nil {
            setStage(.framing)
        } else {
            finishFraming()
        }
    }

    private func checkFramingProgress() {
        guard stage == .framing, let target = targetDisplayZoom else { return }
        let current = currentZoomProvider?() ?? 1
        if current >= target * 0.97 {
            finishFraming()
        }
    }

    private func finishFraming() {
        setStage(.ready)
        cardVisible = true
        if let insight, !insight.look.isNone {
            let previous = applyLook?(insight.look)
            previousLookID = previous
        }
        Haptics.success()
    }

    func remainingZoomFraction() -> CGFloat? {
        guard stage == .framing, let target = targetDisplayZoom else { return nil }
        let current = currentZoomProvider?() ?? 1
        return min(max(current / target, 0.05), 1)
    }

    func updateQualityTips(scope: ScopeData, iso: Float, shutter: Double, shakiness: Double, horizonDeviation: Double) {
        var tips: [String] = []
        if scope.highlightClip > 0.02 {
            let stops = min(max(scope.highlightClip * 20, 0.3), 2)
            tips.append(String(format: "Highlights clipping, lower EV by about %.1f", stops))
        }
        if scope.shadowClip > 0.18 {
            tips.append("Shadows are crushed, raise EV or try an AEB bracket")
        }
        if iso >= 1600 {
            tips.append("High ISO noise, try Night mode or brace the phone")
        }
        if shutter >= 1.0 / 30 && shakiness > 0.35 {
            tips.append("Slow shutter while moving, hold still to avoid blur")
        }
        if abs(horizonDeviation) > 1.5 {
            tips.append(String(format: "Camera tilted %.1f°, level the frame", abs(horizonDeviation)))
        }
        if scope.averageLuma < 0.18 && scope.shadowClip <= 0.18 {
            tips.append("The scene is dark, a longer exposure will lift detail")
        }
        if tips.isEmpty {
            tips.append("Exposure and stability look great")
        }
        if tips != qualityTips {
            qualityTips = tips
        }
    }
}
