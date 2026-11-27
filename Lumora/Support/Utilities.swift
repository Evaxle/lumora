import AVFoundation
import Combine
import CoreLocation
import CoreMotion
import Foundation
import UIKit

enum Haptics {
    static var enabled = true

    static func tap() {
        guard enabled else { return }
        DispatchQueue.main.async {
            let generator = UIImpactFeedbackGenerator(style: .light)
            generator.impactOccurred()
        }
    }

    static func click() {
        guard enabled else { return }
        DispatchQueue.main.async {
            let generator = UISelectionFeedbackGenerator()
            generator.selectionChanged()
        }
    }

    static func shutter() {
        guard enabled else { return }
        DispatchQueue.main.async {
            let generator = UIImpactFeedbackGenerator(style: .rigid)
            generator.impactOccurred(intensity: 0.9)
        }
    }

    static func success() {
        guard enabled else { return }
        DispatchQueue.main.async {
            let generator = UINotificationFeedbackGenerator()
            generator.notificationOccurred(.success)
        }
    }

    static func warning() {
        guard enabled else { return }
        DispatchQueue.main.async {
            let generator = UINotificationFeedbackGenerator()
            generator.notificationOccurred(.warning)
        }
    }
}

final class LocationProvider: NSObject, CLLocationManagerDelegate {
    private let manager = CLLocationManager()
    private(set) var lastLocation: CLLocation?
    private var active = false

    override init() {
        super.init()
        manager.delegate = self
        manager.desiredAccuracy = kCLLocationAccuracyNearestTenMeters
    }

    func start() {
        guard !active else { return }
        active = true
        let status = manager.authorizationStatus
        if status == .notDetermined {
            manager.requestWhenInUseAuthorization()
        }
        manager.startUpdatingLocation()
    }

    func stop() {
        active = false
        manager.stopUpdatingLocation()
    }

    func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        lastLocation = locations.last
    }

    func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) {}

    func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
        if active {
            manager.startUpdatingLocation()
        }
    }
}

final class MotionMonitor: ObservableObject {
    @Published var roll: Double = 0
    @Published var pitch: Double = 0
    @Published var interfaceAngle: Double = 0
    @Published var isLandscape = false
    @Published var isLevel = false
    @Published var shakiness: Double = 0

    private let manager = CMMotionManager()
    private let queue = OperationQueue()
    private var wasLevel = false
    private var lastHapticLevel = Date.distantPast

    init() {
        queue.maxConcurrentOperationCount = 1
        queue.qualityOfService = .userInteractive
    }

    func start() {
        guard manager.isDeviceMotionAvailable, !manager.isDeviceMotionActive else { return }
        manager.deviceMotionUpdateInterval = 1.0 / 30.0
        manager.startDeviceMotionUpdates(to: queue) { [weak self] motion, _ in
            guard let self, let motion else { return }
            let g = motion.gravity
            let rollDeg = atan2(g.x, -g.y) * 180 / Double.pi
            let pitchDeg = atan2(-g.z, sqrt(g.x * g.x + g.y * g.y)) * 180 / Double.pi
            let rate = motion.rotationRate
            let shake = sqrt(rate.x * rate.x + rate.y * rate.y + rate.z * rate.z)
            var angle: Double = 0
            var landscape = false
            if abs(g.x) > abs(g.y) + 0.15 {
                landscape = true
                angle = g.x > 0 ? -90 : 90
            } else if g.y > 0.5 {
                angle = 180
            }
            let flatTilt = abs(g.z) > 0.92
            let levelReference = landscape ? (rollDeg > 0 ? rollDeg - 90 : rollDeg + 90) : rollDeg
            let level = !flatTilt && abs(levelReference) < 0.8
            DispatchQueue.main.async {
                self.roll = rollDeg
                self.pitch = pitchDeg
                self.shakiness = self.shakiness * 0.85 + shake * 0.15
                if self.isLandscape != landscape {
                    self.isLandscape = landscape
                }
                if self.interfaceAngle != angle {
                    self.interfaceAngle = angle
                }
                if level != self.isLevel {
                    self.isLevel = level
                    if level && Date().timeIntervalSince(self.lastHapticLevel) > 1.0 {
                        self.lastHapticLevel = Date()
                        Haptics.click()
                    }
                }
            }
        }
    }

    func stop() {
        manager.stopDeviceMotionUpdates()
    }

    var levelDeviation: Double {
        if isLandscape {
            return roll > 0 ? roll - 90 : roll + 90
        }
        return roll
    }
}

enum Fmt {
    static let shutterStops: [Double] = [
        1.0 / 8000, 1.0 / 6400, 1.0 / 5000, 1.0 / 4000, 1.0 / 3200, 1.0 / 2500, 1.0 / 2000, 1.0 / 1600, 1.0 / 1250, 1.0 / 1000,
        1.0 / 800, 1.0 / 640, 1.0 / 500, 1.0 / 400, 1.0 / 320, 1.0 / 250, 1.0 / 200, 1.0 / 160, 1.0 / 125, 1.0 / 100,
        1.0 / 80, 1.0 / 60, 1.0 / 50, 1.0 / 48, 1.0 / 40, 1.0 / 30, 1.0 / 25, 1.0 / 20, 1.0 / 15, 1.0 / 13, 1.0 / 10, 1.0 / 8,
        1.0 / 6, 1.0 / 5, 1.0 / 4, 0.3, 0.4, 0.5, 0.6, 0.8, 1.0
    ]

    static let isoStops: [Float] = [20, 25, 32, 40, 50, 64, 80, 100, 125, 160, 200, 250, 320, 400, 500, 640, 800, 1000, 1250, 1600, 2000, 2500, 3200, 4000, 5000, 6400, 8000, 10000, 12800]

    static func shutter(_ seconds: Double) -> String {
        guard seconds > 0 else { return "--" }
        if seconds >= 0.3 {
            if abs(seconds - seconds.rounded()) < 0.05 {
                return "\(Int(seconds.rounded()))\""
            }
            return String(format: "%.1f\"", seconds)
        }
        let denominator = 1 / seconds
        if denominator >= 100 {
            return "1/\(Int((denominator / 10).rounded() * 10))"
        }
        return "1/\(Int(denominator.rounded()))"
    }

    static func shutterAngle(_ seconds: Double, fps: Double) -> String {
        let angle = seconds * fps * 360
        return "\(Int(angle.rounded()))°"
    }

    static func iso(_ value: Float) -> String {
        "\(Int(value.rounded()))"
    }

    static func ev(_ value: Float) -> String {
        let rounded = (value * 10).rounded() / 10
        if abs(rounded) < 0.05 {
            return "±0.0"
        }
        return String(format: "%+.1f", rounded)
    }

    static func kelvin(_ value: Float) -> String {
        "\(Int((value / 50).rounded() * 50))K"
    }

    static func zoom(_ value: CGFloat) -> String {
        if value < 1 {
            let text = String(format: "%.1f", value)
            return (text.hasPrefix("0") ? String(text.dropFirst()) : text) + "x"
        }
        if abs(value - value.rounded()) < 0.05 {
            return "\(Int(value.rounded()))x"
        }
        return String(format: "%.1fx", value)
    }

    static func duration(_ seconds: TimeInterval) -> String {
        let total = Int(seconds)
        let h = total / 3600
        let m = (total % 3600) / 60
        let s = total % 60
        if h > 0 {
            return String(format: "%d:%02d:%02d", h, m, s)
        }
        return String(format: "%02d:%02d", m, s)
    }

    static func fps(_ value: Double) -> String {
        if abs(value - value.rounded()) < 0.01 {
            return "\(Int(value.rounded()))"
        }
        return String(format: "%.2f", value)
    }

    static func megapixels(_ dims: CMVideoDimensions) -> String {
        let mp = Double(dims.width) * Double(dims.height) / 1_000_000
        return String(format: "%.0f MP", mp.rounded())
    }

    static func bytes(_ value: Int64) -> String {
        ByteCountFormatter.string(fromByteCount: value, countStyle: .file)
    }
}

enum StorageInfo {
    static func freeBytes() -> Int64 {
        let url = URL(fileURLWithPath: NSHomeDirectory())
        if let values = try? url.resourceValues(forKeys: [.volumeAvailableCapacityForImportantUsageKey]), let capacity = values.volumeAvailableCapacityForImportantUsage {
            return capacity
        }
        return 0
    }

    static func temporaryURL(extension ext: String) -> URL {
        FileManager.default.temporaryDirectory.appendingPathComponent("lumora-\(UUID().uuidString)").appendingPathExtension(ext)
    }

    static var recordingsDirectory: URL {
        let base = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
        let dir = base.appendingPathComponent("Recordings", isDirectory: true)
        if !FileManager.default.fileExists(atPath: dir.path) {
            try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        }
        return dir
    }
}
