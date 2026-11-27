import AVFoundation
import CoreGraphics
import Foundation

enum CaptureMode: String, CaseIterable, Codable, Identifiable {
    case timelapse
    case slowMotion
    case cinema
    case video
    case photo
    case portrait
    case night
    case longExposure

    var id: String { rawValue }

    var title: String {
        switch self {
        case .timelapse: return "TIME-LAPSE"
        case .slowMotion: return "SLO-MO"
        case .cinema: return "CINEMA"
        case .video: return "VIDEO"
        case .photo: return "PHOTO"
        case .portrait: return "PORTRAIT"
        case .night: return "NIGHT"
        case .longExposure: return "LONG EXP"
        }
    }

    var isVideo: Bool {
        switch self {
        case .timelapse, .slowMotion, .cinema, .video: return true
        default: return false
        }
    }

    var usesStacking: Bool {
        self == .night || self == .longExposure
    }

    var needsAudio: Bool {
        self == .video || self == .cinema || self == .slowMotion
    }
}

enum DriveMode: String, CaseIterable, Codable, Identifiable {
    case single
    case burst
    case bracket3
    case bracket5
    case interval

    var id: String { rawValue }

    var title: String {
        switch self {
        case .single: return "Single"
        case .burst: return "Burst"
        case .bracket3: return "AEB ×3"
        case .bracket5: return "AEB ×5"
        case .interval: return "Interval"
        }
    }

    var symbol: String {
        switch self {
        case .single: return "square"
        case .burst: return "square.stack.3d.down.right"
        case .bracket3: return "plusminus"
        case .bracket5: return "plusminus.circle"
        case .interval: return "timer"
        }
    }
}

enum FlashSetting: String, CaseIterable, Codable, Identifiable {
    case off
    case auto
    case on
    case torch

    var id: String { rawValue }

    var symbol: String {
        switch self {
        case .off: return "bolt.slash"
        case .auto: return "bolt.badge.automatic"
        case .on: return "bolt.fill"
        case .torch: return "flashlight.on.fill"
        }
    }

    var avMode: AVCaptureDevice.FlashMode {
        switch self {
        case .off, .torch: return .off
        case .auto: return .auto
        case .on: return .on
        }
    }
}

enum PhotoFileFormat: String, CaseIterable, Codable, Identifiable {
    case heif
    case jpeg
    case png
    case tiff
    case rawDNG
    case rawPlusHEIF
    case proRAW
    case proRAWPlusHEIF

    var id: String { rawValue }

    var title: String {
        switch self {
        case .heif: return "HEIF"
        case .jpeg: return "JPEG"
        case .png: return "PNG"
        case .tiff: return "TIFF"
        case .rawDNG: return "RAW"
        case .rawPlusHEIF: return "RAW+HEIF"
        case .proRAW: return "ProRAW"
        case .proRAWPlusHEIF: return "ProRAW+HEIF"
        }
    }

    var wantsRAW: Bool {
        switch self {
        case .rawDNG, .rawPlusHEIF, .proRAW, .proRAWPlusHEIF: return true
        default: return false
        }
    }

    var wantsProRAW: Bool { self == .proRAW || self == .proRAWPlusHEIF }

    var wantsProcessedCompanion: Bool { self == .rawPlusHEIF || self == .proRAWPlusHEIF }
}

enum PhotoResolutionChoice: String, CaseIterable, Codable, Identifiable {
    case max
    case mp24
    case mp12
    case mp8

    var id: String { rawValue }

    var title: String {
        switch self {
        case .max: return "Max"
        case .mp24: return "24 MP"
        case .mp12: return "12 MP"
        case .mp8: return "8 MP"
        }
    }

    var targetPixels: Int {
        switch self {
        case .max: return Int.max
        case .mp24: return 24_500_000
        case .mp12: return 12_500_000
        case .mp8: return 8_500_000
        }
    }
}

enum QualityPriority: String, CaseIterable, Codable, Identifiable {
    case speed
    case balanced
    case quality

    var id: String { rawValue }

    var title: String { rawValue.capitalized }

    var avValue: AVCapturePhotoOutput.QualityPrioritization {
        switch self {
        case .speed: return .speed
        case .balanced: return .balanced
        case .quality: return .quality
        }
    }
}

enum VideoCodecChoice: String, CaseIterable, Codable, Identifiable {
    case hevc
    case h264
    case proRes422Proxy
    case proRes422LT
    case proRes422
    case proRes422HQ
    case proRes4444

    var id: String { rawValue }

    var title: String {
        switch self {
        case .hevc: return "HEVC"
        case .h264: return "H.264"
        case .proRes422Proxy: return "ProRes Proxy"
        case .proRes422LT: return "ProRes LT"
        case .proRes422: return "ProRes 422"
        case .proRes422HQ: return "ProRes HQ"
        case .proRes4444: return "ProRes 4444"
        }
    }

    var shortTitle: String {
        switch self {
        case .hevc: return "HEVC"
        case .h264: return "H264"
        case .proRes422Proxy: return "PRX"
        case .proRes422LT: return "LT"
        case .proRes422: return "422"
        case .proRes422HQ: return "HQ"
        case .proRes4444: return "4444"
        }
    }

    var codecType: AVVideoCodecType {
        switch self {
        case .hevc: return .hevc
        case .h264: return .h264
        case .proRes422Proxy: return .proRes422Proxy
        case .proRes422LT: return .proRes422LT
        case .proRes422: return .proRes422
        case .proRes422HQ: return .proRes422HQ
        case .proRes4444: return .proRes4444
        }
    }

    var isProRes: Bool { self != .hevc && self != .h264 }

    var bitsPerPixel: Double {
        switch self {
        case .hevc: return 0.11
        case .h264: return 0.19
        default: return 0
        }
    }
}

enum ColorProfile: String, CaseIterable, Codable, Identifiable {
    case standard
    case displayP3
    case hdrHLG
    case appleLog
    case appleLog2

    var id: String { rawValue }

    var title: String {
        switch self {
        case .standard: return "SDR Rec.709"
        case .displayP3: return "Display P3"
        case .hdrHLG: return "HDR HLG"
        case .appleLog: return "Apple Log"
        case .appleLog2: return "Apple Log 2"
        }
    }

    var shortTitle: String {
        switch self {
        case .standard: return "SDR"
        case .displayP3: return "P3"
        case .hdrHLG: return "HDR"
        case .appleLog: return "LOG"
        case .appleLog2: return "LOG2"
        }
    }

    var isTenBit: Bool {
        self == .hdrHLG || self == .appleLog || self == .appleLog2
    }

    var isLog: Bool { self == .appleLog || self == .appleLog2 }

    var captureColorSpace: AVCaptureColorSpace? {
        switch self {
        case .standard: return AVCaptureColorSpace(rawValue: 0)
        case .displayP3: return AVCaptureColorSpace(rawValue: 1)
        case .hdrHLG: return AVCaptureColorSpace(rawValue: 2)
        case .appleLog: return AVCaptureColorSpace(rawValue: 3)
        case .appleLog2:
            if #available(iOS 26.0, *) {
                return AVCaptureColorSpace(rawValue: 4)
            }
            return nil
        }
    }
}

enum BitrateLevel: String, CaseIterable, Codable, Identifiable {
    case low
    case standard
    case high
    case extreme

    var id: String { rawValue }

    var title: String {
        switch self {
        case .low: return "Low"
        case .standard: return "Standard"
        case .high: return "High"
        case .extreme: return "Extreme"
        }
    }

    var multiplier: Double {
        switch self {
        case .low: return 0.5
        case .standard: return 1.0
        case .high: return 2.0
        case .extreme: return 4.0
        }
    }
}

enum AudioCodecChoice: String, CaseIterable, Codable, Identifiable {
    case aac128
    case aac256
    case aac320
    case pcm16
    case pcm24

    var id: String { rawValue }

    var title: String {
        switch self {
        case .aac128: return "AAC 128k"
        case .aac256: return "AAC 256k"
        case .aac320: return "AAC 320k"
        case .pcm16: return "PCM 16-bit"
        case .pcm24: return "PCM 24-bit"
        }
    }

    var isPCM: Bool { self == .pcm16 || self == .pcm24 }

    var bitrate: Int {
        switch self {
        case .aac128: return 128_000
        case .aac256: return 256_000
        case .aac320: return 320_000
        default: return 0
        }
    }
}

enum StabilizationChoice: String, CaseIterable, Codable, Identifiable {
    case off
    case standard
    case cinematic
    case cinematicExtended
    case cinematicEnhanced
    case auto

    var id: String { rawValue }

    var title: String {
        switch self {
        case .off: return "Off"
        case .standard: return "Standard"
        case .cinematic: return "Cinematic"
        case .cinematicExtended: return "Extended"
        case .cinematicEnhanced: return "Action"
        case .auto: return "Auto"
        }
    }

    var avMode: AVCaptureVideoStabilizationMode {
        switch self {
        case .off: return .off
        case .standard: return .standard
        case .cinematic: return .cinematic
        case .cinematicExtended: return .cinematicExtended
        case .cinematicEnhanced:
            if #available(iOS 18.0, *) {
                return .cinematicExtendedEnhanced
            }
            return .cinematicExtended
        case .auto: return .auto
        }
    }
}

enum ExposureProgram: String, CaseIterable, Codable, Identifiable {
    case auto
    case shutterPriority
    case isoPriority
    case manual

    var id: String { rawValue }

    var title: String {
        switch self {
        case .auto: return "A"
        case .shutterPriority: return "S"
        case .isoPriority: return "ISO"
        case .manual: return "M"
        }
    }

    var longTitle: String {
        switch self {
        case .auto: return "Auto"
        case .shutterPriority: return "Shutter Priority"
        case .isoPriority: return "ISO Priority"
        case .manual: return "Manual"
        }
    }
}

enum WhiteBalancePreset: String, CaseIterable, Codable, Identifiable {
    case auto
    case daylight
    case cloudy
    case shade
    case tungsten
    case fluorescent
    case flash
    case custom

    var id: String { rawValue }

    var title: String {
        switch self {
        case .auto: return "AWB"
        case .daylight: return "Daylight"
        case .cloudy: return "Cloudy"
        case .shade: return "Shade"
        case .tungsten: return "Tungsten"
        case .fluorescent: return "Fluorescent"
        case .flash: return "Flash"
        case .custom: return "Kelvin"
        }
    }

    var symbol: String {
        switch self {
        case .auto: return "a.circle"
        case .daylight: return "sun.max"
        case .cloudy: return "cloud"
        case .shade: return "building.2"
        case .tungsten: return "lightbulb"
        case .fluorescent: return "light.panel"
        case .flash: return "bolt"
        case .custom: return "thermometer.medium"
        }
    }

    var kelvin: Float {
        switch self {
        case .auto: return 5500
        case .daylight: return 5500
        case .cloudy: return 6500
        case .shade: return 7500
        case .tungsten: return 3200
        case .fluorescent: return 4000
        case .flash: return 5600
        case .custom: return 5500
        }
    }
}

enum FocusAssistMode: String, CaseIterable, Codable, Identifiable {
    case off
    case peaking
    case loupe
    case both

    var id: String { rawValue }

    var title: String {
        switch self {
        case .off: return "Off"
        case .peaking: return "Peaking"
        case .loupe: return "Loupe"
        case .both: return "Peaking + Loupe"
        }
    }

    var showsPeaking: Bool { self == .peaking || self == .both }
    var showsLoupe: Bool { self == .loupe || self == .both }
}

enum PeakingColor: String, CaseIterable, Codable, Identifiable {
    case red
    case green
    case blue
    case yellow
    case white

    var id: String { rawValue }

    var rgb: (Double, Double, Double) {
        switch self {
        case .red: return (1, 0.15, 0.15)
        case .green: return (0.2, 1, 0.3)
        case .blue: return (0.2, 0.6, 1)
        case .yellow: return (1, 0.9, 0.1)
        case .white: return (1, 1, 1)
        }
    }
}

enum GridStyle: String, CaseIterable, Codable, Identifiable {
    case off
    case thirds
    case golden
    case spiral
    case quarters
    case diagonal
    case center
    case rabatment

    var id: String { rawValue }

    var title: String {
        switch self {
        case .off: return "Off"
        case .thirds: return "Rule of Thirds"
        case .golden: return "Golden Ratio"
        case .spiral: return "Golden Spiral"
        case .quarters: return "4×4 Grid"
        case .diagonal: return "Diagonals"
        case .center: return "Center Cross"
        case .rabatment: return "Rabatment"
        }
    }
}

enum ScopeKind: String, CaseIterable, Codable, Identifiable {
    case off
    case luma
    case rgb
    case waveform
    case parade
    case vectorscope

    var id: String { rawValue }

    var title: String {
        switch self {
        case .off: return "Off"
        case .luma: return "Histogram"
        case .rgb: return "RGB Histogram"
        case .waveform: return "Waveform"
        case .parade: return "RGB Parade"
        case .vectorscope: return "Vectorscope"
        }
    }
}

enum ExposureAssist: String, CaseIterable, Codable, Identifiable {
    case off
    case zebras
    case falseColor

    var id: String { rawValue }

    var title: String {
        switch self {
        case .off: return "Off"
        case .zebras: return "Zebras"
        case .falseColor: return "False Color"
        }
    }
}

struct AspectRatioChoice: Codable, Hashable, Identifiable {
    let long: Double
    let short: Double
    let label: String

    var id: String { label }

    var ratio: Double { long / short }

    var isNative: Bool { label == "4:3" }

    static let r4x3 = AspectRatioChoice(long: 4, short: 3, label: "4:3")
    static let r1x1 = AspectRatioChoice(long: 1, short: 1, label: "1:1")
    static let r5x4 = AspectRatioChoice(long: 5, short: 4, label: "5:4")
    static let r3x2 = AspectRatioChoice(long: 3, short: 2, label: "3:2")
    static let r16x9 = AspectRatioChoice(long: 16, short: 9, label: "16:9")
    static let r185 = AspectRatioChoice(long: 1.85, short: 1, label: "1.85:1")
    static let r2x1 = AspectRatioChoice(long: 2, short: 1, label: "2:1")
    static let r239 = AspectRatioChoice(long: 2.39, short: 1, label: "2.39:1")
    static let rXPan = AspectRatioChoice(long: 65, short: 24, label: "65:24")

    static let all: [AspectRatioChoice] = [.r4x3, .r1x1, .r5x4, .r3x2, .r16x9, .r185, .r2x1, .r239, .rXPan]
}

enum AnamorphicSqueeze: String, CaseIterable, Codable, Identifiable {
    case none
    case x133
    case x155
    case x180
    case x200

    var id: String { rawValue }

    var factor: Double {
        switch self {
        case .none: return 1
        case .x133: return 1.33
        case .x155: return 1.55
        case .x180: return 1.8
        case .x200: return 2.0
        }
    }

    var title: String {
        switch self {
        case .none: return "Off"
        case .x133: return "1.33×"
        case .x155: return "1.55×"
        case .x180: return "1.8×"
        case .x200: return "2×"
        }
    }
}

enum SlowMotionPlayback: String, CaseIterable, Codable, Identifiable {
    case native
    case conform24
    case conform25
    case conform30
    case conform60

    var id: String { rawValue }

    var title: String {
        switch self {
        case .native: return "Native (edit later)"
        case .conform24: return "Conform to 24p"
        case .conform25: return "Conform to 25p"
        case .conform30: return "Conform to 30p"
        case .conform60: return "Conform to 60p"
        }
    }

    var playbackFPS: Double? {
        switch self {
        case .native: return nil
        case .conform24: return 24
        case .conform25: return 25
        case .conform30: return 30
        case .conform60: return 60
        }
    }
}

enum TimelapseInterval: String, CaseIterable, Codable, Identifiable {
    case quarter
    case half
    case one
    case two
    case five
    case ten
    case thirty

    var id: String { rawValue }

    var seconds: Double {
        switch self {
        case .quarter: return 0.25
        case .half: return 0.5
        case .one: return 1
        case .two: return 2
        case .five: return 5
        case .ten: return 10
        case .thirty: return 30
        }
    }

    var title: String {
        switch self {
        case .quarter: return "¼ s"
        case .half: return "½ s"
        case .one: return "1 s"
        case .two: return "2 s"
        case .five: return "5 s"
        case .ten: return "10 s"
        case .thirty: return "30 s"
        }
    }
}

enum StackStyle: String, CaseIterable, Codable, Identifiable {
    case motionBlur
    case lightTrails
    case alignedNight

    var id: String { rawValue }

    var title: String {
        switch self {
        case .motionBlur: return "Silky Motion"
        case .lightTrails: return "Light Trails"
        case .alignedNight: return "Night Stack"
        }
    }
}

enum LongExposureDuration: String, CaseIterable, Codable, Identifiable {
    case s1
    case s2
    case s4
    case s8
    case s15
    case s30

    var id: String { rawValue }

    var seconds: Double {
        switch self {
        case .s1: return 1
        case .s2: return 2
        case .s4: return 4
        case .s8: return 8
        case .s15: return 15
        case .s30: return 30
        }
    }

    var title: String { "\(Int(seconds))s" }
}

enum NightFrameCount: Int, CaseIterable, Codable, Identifiable {
    case f8 = 8
    case f16 = 16
    case f32 = 32
    case f64 = 64

    var id: Int { rawValue }
}

enum TimerSetting: Int, CaseIterable, Codable, Identifiable {
    case off = 0
    case s3 = 3
    case s5 = 5
    case s10 = 10

    var id: Int { rawValue }

    var title: String { self == .off ? "Off" : "\(rawValue)s" }
}

enum DateStampColor: String, CaseIterable, Codable, Identifiable {
    case orange
    case red
    case yellow
    case white

    var id: String { rawValue }

    var rgb: (Double, Double, Double) {
        switch self {
        case .orange: return (1.0, 0.55, 0.12)
        case .red: return (1.0, 0.22, 0.12)
        case .yellow: return (1.0, 0.86, 0.25)
        case .white: return (0.96, 0.96, 0.92)
        }
    }
}

enum DateStampFormat: String, CaseIterable, Codable, Identifiable {
    case classic
    case classicTime
    case american
    case european
    case iso

    var id: String { rawValue }

    var pattern: String {
        switch self {
        case .classic: return "yy MM dd"
        case .classicTime: return "yy/MM/dd HH:mm"
        case .american: return "MM dd 'yy"
        case .european: return "dd MM 'yy"
        case .iso: return "yyyy-MM-dd HH:mm"
        }
    }

    var title: String {
        switch self {
        case .classic: return "26 04 29"
        case .classicTime: return "26/04/29 13:20"
        case .american: return "04 29 '26"
        case .european: return "29 04 '26"
        case .iso: return "2026-04-29 13:20"
        }
    }
}

struct VideoResolution: Hashable, Codable, Identifiable {
    let width: Int
    let height: Int

    var id: String { "\(width)x\(height)" }

    var pixelCount: Int { width * height }

    var label: String {
        switch (width, height) {
        case (3840, 2160): return "4K"
        case (4096, 2160): return "DCI 4K"
        case (1920, 1080): return "1080p"
        case (1280, 720): return "720p"
        case (640, 480): return "480p"
        case (1920, 1440): return "1440p 4:3"
        case (4032, 3024): return "Open Gate 12MP"
        case (2592, 1944): return "5MP 4:3"
        case (3264, 2448): return "8MP 4:3"
        case (3088, 2316): return "7MP 4:3"
        case (2048, 1536): return "3MP 4:3"
        case (1024, 768): return "XGA 4:3"
        default:
            let ratio = Double(width) / Double(max(height, 1))
            let tag = abs(ratio - 16.0 / 9.0) < 0.02 ? "16:9" : (abs(ratio - 4.0 / 3.0) < 0.02 ? "4:3" : String(format: "%.2f:1", ratio))
            return "\(height)p \(tag)"
        }
    }

    var detail: String { "\(width)×\(height)" }

    static let uhd = VideoResolution(width: 3840, height: 2160)
    static let fhd = VideoResolution(width: 1920, height: 1080)
    static let hd = VideoResolution(width: 1280, height: 720)
}

struct CaptureToast: Identifiable, Equatable {
    let id = UUID()
    let text: String
    let symbol: String
}
