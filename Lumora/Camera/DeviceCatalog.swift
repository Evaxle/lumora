import AVFoundation
import CoreMedia
import Foundation

struct LensOption: Identifiable, Hashable {
    let id: String
    let name: String
    let shortName: String
    let position: AVCaptureDevice.Position
    let isVirtual: Bool
    let displayMultiplier: CGFloat
    let zoomPresets: [CGFloat]
    let maxDisplayZoom: CGFloat
    let minDisplayZoom: CGFloat
    let symbol: String
}

struct FormatInfo {
    let format: AVCaptureDevice.Format
    let width: Int
    let height: Int
    let minFPS: Double
    let maxFPS: Double
    let pixelFormat: OSType
    let isTenBit: Bool
    let colorSpaces: [AVCaptureColorSpace]
    let hdr: Bool
    let binned: Bool
    let cinematic: Bool

    var resolution: VideoResolution { VideoResolution(width: width, height: height) }

    func supports(fps: Double) -> Bool {
        format.videoSupportedFrameRateRanges.contains { range in
            range.minFrameRate <= fps + 0.01 && range.maxFrameRate >= fps - 0.01
        }
    }

    func supports(profile: ColorProfile) -> Bool {
        guard let space = profile.captureColorSpace else { return false }
        guard colorSpaces.contains(space) else { return false }
        switch profile {
        case .standard, .displayP3:
            return !isTenBit
        case .hdrHLG, .appleLog, .appleLog2:
            return isTenBit
        }
    }
}

struct Capabilities {
    var supportsProRAW = false
    var supportsBayerRAW = false
    var supportsLivePhoto = false
    var supportsDepth = false
    var supportsFlash = false
    var supportsTorch = false
    var maxBracketCount = 0
    var photoDimensions: [CMVideoDimensions] = []
    var videoCodecs: [VideoCodecChoice] = [.hevc, .h264]
    var colorProfiles: [ColorProfile] = [.standard]
    var resolutionFPS: [VideoResolution: [Double]] = [:]
    var supportsCinematicVideo = false
    var supportsCenterStage = false
    var supportsShutterSoundSuppression = false
    var supportsStereoAudio = false
    var stabilizationModes: [StabilizationChoice] = [.off, .standard]
    var isoRange: ClosedRange<Float> = 25...3200
    var shutterRange: ClosedRange<Double> = (1.0 / 8000)...(1.0 / 3)
    var biasRange: ClosedRange<Float> = -8...8
    var maxWhiteBalanceGain: Float = 4
    var minFocusDistance: Int = 0
    var supportsManualFocus = true
    var fieldOfView: Float = 70
    var lensAperture: Float = 1.8
    var deviceName: String = ""

    var sortedResolutions: [VideoResolution] {
        resolutionFPS.keys.sorted { a, b in
            if a.pixelCount == b.pixelCount {
                return a.width > b.width
            }
            return a.pixelCount > b.pixelCount
        }
    }
}

enum DeviceCatalog {
    static let standardFrameRates: [Double] = [24, 25, 30, 48, 50, 60, 100, 120, 200, 240]

    static var discoverableTypes: [AVCaptureDevice.DeviceType] {
        [.builtInTripleCamera, .builtInDualWideCamera, .builtInDualCamera, .builtInWideAngleCamera, .builtInUltraWideCamera, .builtInTelephotoCamera, .builtInTrueDepthCamera]
    }

    static func allDevices() -> [AVCaptureDevice] {
        AVCaptureDevice.DiscoverySession(deviceTypes: discoverableTypes, mediaType: .video, position: .unspecified).devices
    }

    static func preferredBackVirtual(in devices: [AVCaptureDevice]) -> AVCaptureDevice? {
        let order: [AVCaptureDevice.DeviceType] = [.builtInTripleCamera, .builtInDualWideCamera, .builtInDualCamera]
        for type in order {
            if let found = devices.first(where: { $0.deviceType == type && $0.position == .back }) {
                return found
            }
        }
        return nil
    }

    static func backWide(in devices: [AVCaptureDevice]) -> AVCaptureDevice? {
        devices.first { $0.deviceType == .builtInWideAngleCamera && $0.position == .back }
    }

    static func displayMultiplier(for device: AVCaptureDevice, reference: AVCaptureDevice?) -> CGFloat {
        if #available(iOS 18.0, *) {
            let value = device.displayVideoZoomFactorMultiplier
            if value > 0.01 {
                return value
            }
        }
        if device.isVirtualDevice {
            let hasUltraWide = device.constituentDevices.contains { $0.deviceType == .builtInUltraWideCamera }
            if hasUltraWide, let first = device.virtualDeviceSwitchOverVideoZoomFactors.first {
                return 1 / CGFloat(truncating: first)
            }
            return 1
        }
        guard let reference, reference.uniqueID != device.uniqueID else { return 1 }
        let refFOV = Double(reference.activeFormat.videoFieldOfView) * Double.pi / 180
        let fov = Double(device.activeFormat.videoFieldOfView) * Double.pi / 180
        guard fov > 0.01, refFOV > 0.01 else { return 1 }
        let ratio = tan(refFOV / 2) / tan(fov / 2)
        return CGFloat((ratio * 10).rounded() / 10)
    }

    static func makeLens(for device: AVCaptureDevice, reference: AVCaptureDevice?) -> LensOption {
        let multiplier = displayMultiplier(for: device, reference: reference)
        var presets: [CGFloat] = []
        let minDisplay = max(device.minAvailableVideoZoomFactor * multiplier, 0.1)
        if device.isVirtualDevice {
            presets.append(minDisplay)
            for factor in device.virtualDeviceSwitchOverVideoZoomFactors {
                presets.append(CGFloat(truncating: factor) * multiplier)
            }
            if !presets.contains(where: { abs($0 - 1) < 0.05 }) {
                presets.append(1)
            }
        } else {
            presets.append(multiplier)
        }
        if device.position == .back {
            let wideCrop: CGFloat = 2
            if !presets.contains(where: { abs($0 - wideCrop) < 0.2 }) {
                presets.append(wideCrop)
            }
        }
        let optical = presets.max() ?? 1
        let maxAvailable = device.maxAvailableVideoZoomFactor * multiplier
        let cap = min(maxAvailable, max(optical * 5, 10))
        let doubled = optical * 2
        if doubled <= cap && !presets.contains(where: { abs($0 - doubled) < 0.2 }) {
            presets.append(doubled)
        }
        let filtered = Array(Set(presets.map { ($0 * 10).rounded() / 10 })).filter { $0 >= minDisplay - 0.01 && $0 <= cap + 0.01 }.sorted()
        let name: String
        let short: String
        let symbol: String
        switch device.deviceType {
        case .builtInTripleCamera:
            name = "Triple Camera"
            short = "AUTO"
            symbol = "camera.circle"
        case .builtInDualWideCamera:
            name = "Dual Wide Camera"
            short = "AUTO"
            symbol = "camera.circle"
        case .builtInDualCamera:
            name = "Dual Camera"
            short = "AUTO"
            symbol = "camera.circle"
        case .builtInUltraWideCamera:
            name = "Ultra Wide"
            short = "UW"
            symbol = "camera.aperture"
        case .builtInTelephotoCamera:
            name = "Telephoto"
            short = "TELE"
            symbol = "scope"
        case .builtInTrueDepthCamera:
            name = "Front TrueDepth"
            short = "FRONT"
            symbol = "person.crop.circle"
        default:
            name = device.position == .front ? "Front Camera" : "Wide"
            short = device.position == .front ? "FRONT" : "WIDE"
            symbol = device.position == .front ? "person.crop.circle" : "camera"
        }
        return LensOption(id: device.uniqueID, name: name, shortName: short, position: device.position, isVirtual: device.isVirtualDevice, displayMultiplier: multiplier, zoomPresets: filtered.isEmpty ? [1] : filtered, maxDisplayZoom: cap, minDisplayZoom: minDisplay, symbol: symbol)
    }

    static func discoverLenses() -> [LensOption] {
        let devices = allDevices()
        let reference = backWide(in: devices)
        var result: [LensOption] = []
        if let virtual = preferredBackVirtual(in: devices) {
            result.append(makeLens(for: virtual, reference: reference))
        }
        let physicalBackOrder: [AVCaptureDevice.DeviceType] = [.builtInUltraWideCamera, .builtInWideAngleCamera, .builtInTelephotoCamera]
        for type in physicalBackOrder {
            for device in devices where device.deviceType == type && device.position == .back {
                result.append(makeLens(for: device, reference: reference))
            }
        }
        if let front = devices.first(where: { $0.position == .front && $0.deviceType == .builtInTrueDepthCamera }) ?? devices.first(where: { $0.position == .front }) {
            result.append(makeLens(for: front, reference: nil))
        }
        return result
    }

    static func formatInfos(for device: AVCaptureDevice) -> [FormatInfo] {
        device.formats.compactMap { format in
            let dims = CMVideoFormatDescriptionGetDimensions(format.formatDescription)
            let subtype = CMFormatDescriptionGetMediaSubType(format.formatDescription)
            let tenBit = subtype == kCVPixelFormatType_420YpCbCr10BiPlanarVideoRange || subtype == kCVPixelFormatType_420YpCbCr10BiPlanarFullRange
            let ranges = format.videoSupportedFrameRateRanges
            guard !ranges.isEmpty else { return nil }
            let maxFPS = ranges.map { $0.maxFrameRate }.max() ?? 30
            let minFPS = ranges.map { $0.minFrameRate }.min() ?? 1
            var cinematic = false
            if #available(iOS 26.0, *) {
                cinematic = format.isCinematicVideoCaptureSupported
            }
            return FormatInfo(format: format, width: Int(dims.width), height: Int(dims.height), minFPS: minFPS, maxFPS: maxFPS, pixelFormat: subtype, isTenBit: tenBit, colorSpaces: format.supportedColorSpaces, hdr: format.isVideoHDRSupported, binned: format.isVideoBinned, cinematic: cinematic)
        }
    }

    static func resolutionTable(for device: AVCaptureDevice, profile: ColorProfile) -> [VideoResolution: [Double]] {
        var table: [VideoResolution: Set<Double>] = [:]
        for info in formatInfos(for: device) where info.supports(profile: profile) && info.width >= 640 {
            let res = info.resolution
            for fps in standardFrameRates where info.supports(fps: fps) {
                table[res, default: []].insert(fps)
            }
        }
        var output: [VideoResolution: [Double]] = [:]
        for (key, value) in table where !value.isEmpty {
            output[key] = value.sorted()
        }
        return output
    }

    static func availableProfiles(for device: AVCaptureDevice) -> [ColorProfile] {
        let infos = formatInfos(for: device)
        return ColorProfile.allCases.filter { profile in
            infos.contains { $0.supports(profile: profile) }
        }
    }

    static func bestFormat(for device: AVCaptureDevice, resolution: VideoResolution, fps: Double, profile: ColorProfile, wantCinematic: Bool) -> FormatInfo? {
        let infos = formatInfos(for: device)
        var candidates = infos.filter { $0.width == resolution.width && $0.height == resolution.height && $0.supports(fps: fps) && $0.supports(profile: profile) }
        if candidates.isEmpty {
            candidates = infos.filter { $0.width == resolution.width && $0.height == resolution.height && $0.supports(fps: fps) }
        }
        if candidates.isEmpty {
            candidates = infos.filter { $0.supports(fps: fps) && $0.supports(profile: profile) }
                .sorted { abs($0.width * $0.height - resolution.pixelCount) < abs($1.width * $1.height - resolution.pixelCount) }
            if let first = candidates.first {
                candidates = candidates.filter { $0.width == first.width && $0.height == first.height }
            }
        }
        if wantCinematic {
            let cinematic = candidates.filter { $0.cinematic }
            if !cinematic.isEmpty {
                candidates = cinematic
            }
        }
        return candidates.sorted { a, b in
            if a.binned != b.binned {
                return !a.binned
            }
            let aFull = a.pixelFormat == kCVPixelFormatType_420YpCbCr8BiPlanarFullRange
            let bFull = b.pixelFormat == kCVPixelFormatType_420YpCbCr8BiPlanarFullRange
            if aFull != bFull {
                return aFull
            }
            if a.hdr != b.hdr {
                return a.hdr
            }
            return a.maxFPS < b.maxFPS
        }.first
    }

    static func capabilities(for device: AVCaptureDevice, photoOutput: AVCapturePhotoOutput, profile: ColorProfile) -> Capabilities {
        var caps = Capabilities()
        caps.deviceName = device.localizedName
        caps.supportsProRAW = photoOutput.isAppleProRAWSupported
        caps.supportsBayerRAW = photoOutput.availableRawPhotoPixelFormatTypes.contains { AVCapturePhotoOutput.isBayerRAWPixelFormat($0) }
        caps.supportsLivePhoto = photoOutput.isLivePhotoCaptureSupported
        caps.supportsDepth = photoOutput.isDepthDataDeliverySupported
        caps.supportsFlash = device.hasFlash
        caps.supportsTorch = device.hasTorch
        caps.maxBracketCount = photoOutput.maxBracketedCapturePhotoCount
        caps.photoDimensions = device.activeFormat.supportedMaxPhotoDimensions
        caps.colorProfiles = availableProfiles(for: device)
        caps.resolutionFPS = resolutionTable(for: device, profile: profile)
        if #available(iOS 18.0, *) {
            caps.supportsShutterSoundSuppression = photoOutput.isShutterSoundSuppressionSupported
        }
        caps.supportsCenterStage = device.activeFormat.isCenterStageSupported
        if #available(iOS 26.0, *) {
            caps.supportsCinematicVideo = device.formats.contains { $0.isCinematicVideoCaptureSupported }
        }
        var stabs: [StabilizationChoice] = [.off]
        let format = device.activeFormat
        if format.isVideoStabilizationModeSupported(.standard) { stabs.append(.standard) }
        if format.isVideoStabilizationModeSupported(.cinematic) { stabs.append(.cinematic) }
        if format.isVideoStabilizationModeSupported(.cinematicExtended) { stabs.append(.cinematicExtended) }
        if #available(iOS 18.0, *) {
            if format.isVideoStabilizationModeSupported(.cinematicExtendedEnhanced) { stabs.append(.cinematicEnhanced) }
        }
        stabs.append(.auto)
        caps.stabilizationModes = stabs
        let minISO = format.minISO
        let maxISO = format.maxISO
        if maxISO > minISO {
            caps.isoRange = minISO...maxISO
        }
        let minDur = CMTimeGetSeconds(format.minExposureDuration)
        let maxDur = CMTimeGetSeconds(format.maxExposureDuration)
        if maxDur > minDur, minDur > 0 {
            caps.shutterRange = minDur...maxDur
        }
        if device.maxExposureTargetBias > device.minExposureTargetBias {
            caps.biasRange = device.minExposureTargetBias...device.maxExposureTargetBias
        }
        caps.maxWhiteBalanceGain = device.maxWhiteBalanceGain
        caps.minFocusDistance = device.minimumFocusDistance
        caps.supportsManualFocus = device.isLockingFocusWithCustomLensPositionSupported
        caps.fieldOfView = format.videoFieldOfView
        caps.lensAperture = device.lensAperture
        return caps
    }
}
