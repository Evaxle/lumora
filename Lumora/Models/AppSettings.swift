import Combine
import Foundation

struct CameraSettings: Codable, Equatable {
    var mode: CaptureMode = .photo
    var drive: DriveMode = .single
    var flash: FlashSetting = .off
    var photoFormat: PhotoFileFormat = .heif
    var photoResolution: PhotoResolutionChoice = .mp12
    var qualityPriority: QualityPriority = .balanced
    var jpegQuality: Double = 0.92
    var livePhoto: Bool = false
    var timer: TimerSetting = .off
    var intervalSeconds: Double = 5
    var intervalCount: Int = 20
    var burstLimit: Int = 60
    var bracketStep: Double = 1.0
    var mergeBracketHDR: Bool = true
    var aspect: AspectRatioChoice = .r4x3
    var anamorphic: AnamorphicSqueeze = .none
    var mirrorFront: Bool = true
    var shutterSound: Bool = true
    var geotag: Bool = false
    var keepOriginal: Bool = false
    var videoResolution: VideoResolution = .uhd
    var videoFPS: Double = 30
    var cinemaResolution: VideoResolution = .uhd
    var cinemaFPS: Double = 24
    var slowMoResolution: VideoResolution = .fhd
    var slowMoFPS: Double = 240
    var slowMoPlayback: SlowMotionPlayback = .conform30
    var timelapseResolution: VideoResolution = .uhd
    var timelapseInterval: TimelapseInterval = .one
    var codec: VideoCodecChoice = .hevc
    var colorProfile: ColorProfile = .standard
    var bitrate: BitrateLevel = .standard
    var audioCodec: AudioCodecChoice = .aac256
    var stereoAudio: Bool = true
    var windNoiseReduction: Bool = true
    var stabilization: StabilizationChoice = .standard
    var lowLightBoost: Bool = true
    var autoMotion: Bool = false
    var shutterAngleDisplay: Bool = false
    var bakeLookIntoVideo: Bool = true
    var bakeLogToRec709: Bool = false
    var letterboxBurnIn: Bool = false
    var lookID: String = "none"
    var lookStrength: Double = 1.0
    var grain: Double = 0
    var grainSize: Double = 1.6
    var halation: Double = 0
    var bloom: Double = 0
    var vignette: Double = 0
    var dateStamp: Bool = false
    var dateStampColor: DateStampColor = .orange
    var dateStampFormat: DateStampFormat = .classicTime
    var grid: GridStyle = .thirds
    var showLevel: Bool = true
    var scope: ScopeKind = .off
    var exposureAssist: ExposureAssist = .off
    var zebraThreshold: Double = 0.95
    var focusAssist: FocusAssistMode = .off
    var peakingColor: PeakingColor = .red
    var peakingSensitivity: Double = 0.5
    var audioMeters: Bool = true
    var stackStyle: StackStyle = .motionBlur
    var longExposure: LongExposureDuration = .s2
    var nightFrames: NightFrameCount = .f16
    var lockLens: Bool = false
    var autoMacro: Bool = true
    var faceDrivenAF: Bool = true
    var smoothAutofocus: Bool = true
    var haptics: Bool = true
    var hardwareShutter: Bool = true
    var autoISOLimit: Float = 0
    var cinematicVideo: Bool = true
    var simulatedAperture: Float = 0
    var portraitBlur: Double = 0.6
    var showHUD: Bool = true
    var saveToAlbum: Bool = true
    var lockFocusOnRecord: Bool = false
    var recordDNGPreview: Bool = false
}

extension CameraSettings {
    var sessionSignature: [String] {
        [
            mode.rawValue,
            videoResolution.id,
            "\(videoFPS)",
            cinemaResolution.id,
            "\(cinemaFPS)",
            slowMoResolution.id,
            "\(slowMoFPS)",
            slowMoPlayback.rawValue,
            timelapseResolution.id,
            colorProfile.rawValue,
            stabilization.rawValue,
            photoFormat.rawValue,
            photoResolution.rawValue,
            "\(livePhoto)",
            drive.rawValue,
            "\(stereoAudio)",
            "\(windNoiseReduction)",
            "\(cinematicVideo)",
            "\(lockLens)",
            "\(autoMacro)"
        ]
    }
}

struct CameraPreset: Codable, Identifiable, Equatable {
    var id: UUID = UUID()
    var name: String
    var symbol: String
    var settings: CameraSettings
    var builtIn: Bool = false
}

final class SettingsStore: ObservableObject {
    @Published var value: CameraSettings {
        didSet { scheduleSave() }
    }

    @Published var presets: [CameraPreset] {
        didSet { savePresets() }
    }

    @Published var importedLooks: [ImportedLUT] {
        didSet { saveImportedLooks() }
    }

    private let defaults = UserDefaults.standard
    private let settingsKey = "lumora.settings.v1"
    private let presetsKey = "lumora.presets.v1"
    private let looksKey = "lumora.looks.v1"
    private var pendingSave: DispatchWorkItem?

    init() {
        if let data = defaults.data(forKey: settingsKey), let decoded = try? JSONDecoder().decode(CameraSettings.self, from: data) {
            value = decoded
        } else {
            value = CameraSettings()
        }
        if let data = defaults.data(forKey: presetsKey), let decoded = try? JSONDecoder().decode([CameraPreset].self, from: data), !decoded.isEmpty {
            presets = decoded
        } else {
            presets = SettingsStore.builtInPresets()
        }
        if let data = defaults.data(forKey: looksKey), let decoded = try? JSONDecoder().decode([ImportedLUT].self, from: data) {
            importedLooks = decoded
        } else {
            importedLooks = []
        }
    }

    func update(_ change: (inout CameraSettings) -> Void) {
        var copy = value
        change(&copy)
        if copy != value {
            value = copy
        }
    }

    func resetAll() {
        value = CameraSettings()
    }

    func savePreset(named name: String, symbol: String) {
        presets.append(CameraPreset(name: name, symbol: symbol, settings: value))
    }

    func apply(_ preset: CameraPreset) {
        value = preset.settings
    }

    func deletePresets(at offsets: IndexSet) {
        var copy = presets
        for index in offsets.sorted(by: >) where index < copy.count {
            copy.remove(at: index)
        }
        presets = copy
    }

    private func scheduleSave() {
        pendingSave?.cancel()
        let snapshot = value
        let work = DispatchWorkItem { [weak self] in
            guard let self else { return }
            if let data = try? JSONEncoder().encode(snapshot) {
                self.defaults.set(data, forKey: self.settingsKey)
            }
        }
        pendingSave = work
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.4, execute: work)
    }

    private func savePresets() {
        if let data = try? JSONEncoder().encode(presets) {
            defaults.set(data, forKey: presetsKey)
        }
    }

    private func saveImportedLooks() {
        if let data = try? JSONEncoder().encode(importedLooks) {
            defaults.set(data, forKey: looksKey)
        }
    }

    static func builtInPresets() -> [CameraPreset] {
        var cinema = CameraSettings()
        cinema.mode = .cinema
        cinema.cinemaFPS = 24
        cinema.autoMotion = true
        cinema.aspect = .r239
        cinema.lookID = "cine500t"
        cinema.stabilization = .cinematic
        cinema.shutterAngleDisplay = true
        cinema.grid = .thirds

        var sports = CameraSettings()
        sports.mode = .video
        sports.videoResolution = .uhd
        sports.videoFPS = 60
        sports.stabilization = .cinematicEnhanced
        sports.bitrate = .high

        var slomo = CameraSettings()
        slomo.mode = .slowMotion
        slomo.slowMoResolution = .fhd
        slomo.slowMoFPS = 240
        slomo.slowMoPlayback = .conform30

        var street = CameraSettings()
        street.mode = .photo
        street.lookID = "mono400"
        street.grain = 0.35
        street.aspect = .r3x2
        street.photoFormat = .rawPlusHEIF

        var night = CameraSettings()
        night.mode = .longExposure
        night.stackStyle = .lightTrails
        night.longExposure = .s8

        var vlog = CameraSettings()
        vlog.mode = .video
        vlog.videoResolution = .uhd
        vlog.videoFPS = 30
        vlog.stabilization = .cinematicExtended
        vlog.lookID = "pro400"

        var film = CameraSettings()
        film.mode = .photo
        film.lookID = "fuji160c"
        film.grain = 0.25
        film.halation = 0.2
        film.dateStamp = true
        film.vignette = 0.25

        var log = CameraSettings()
        log.mode = .video
        log.codec = .proRes422HQ
        log.colorProfile = .appleLog
        log.videoResolution = .uhd
        log.videoFPS = 24
        log.autoMotion = true

        return [
            CameraPreset(name: "Cinema 24p 180°", symbol: "film", settings: cinema, builtIn: true),
            CameraPreset(name: "Action 4K60", symbol: "figure.run", settings: sports, builtIn: true),
            CameraPreset(name: "Slo-Mo 240", symbol: "slowmo", settings: slomo, builtIn: true),
            CameraPreset(name: "Street Mono", symbol: "camera.aperture", settings: street, builtIn: true),
            CameraPreset(name: "Light Trails", symbol: "car.rear.and.tire.marks", settings: night, builtIn: true),
            CameraPreset(name: "Vlog", symbol: "person.crop.square", settings: vlog, builtIn: true),
            CameraPreset(name: "Film Date Stamp", symbol: "calendar", settings: film, builtIn: true),
            CameraPreset(name: "ProRes Log", symbol: "waveform.path.ecg", settings: log, builtIn: true)
        ]
    }
}
