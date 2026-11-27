import AVFoundation
import Combine
import CoreImage
import Foundation
import ImageIO
import UIKit

enum AuthState {
    case unknown
    case authorized
    case denied
}

final class CameraEngine: NSObject, ObservableObject {
    let settings: SettingsStore
    let compose: ComposeController
    let motion: MotionMonitor

    let session: AVCaptureSession
    let previewLayer: AVCaptureVideoPreviewLayer
    let sessionQueue = DispatchQueue(label: "lumora.session")
    let videoQueue = DispatchQueue(label: "lumora.video", qos: .userInteractive)
    let audioQueue = DispatchQueue(label: "lumora.audio", qos: .userInitiated)
    let processingQueue = DispatchQueue(label: "lumora.processing", qos: .userInitiated)
    let photoOutput = AVCapturePhotoOutput()
    let videoOutput = AVCaptureVideoDataOutput()
    let audioOutput = AVCaptureAudioDataOutput()
    var metadataOutput: AVCaptureMetadataOutput?
    var videoInput: AVCaptureDeviceInput?
    var audioInput: AVCaptureDeviceInput?
    let frameStore = FrameStore()
    let scopeAnalyzer = ScopeAnalyzer()
    let location = LocationProvider()

    var rotationCoordinator: AVCaptureDevice.RotationCoordinator?
    var rotationObservations: [NSKeyValueObservation] = []
    var notificationTokens: [NSObjectProtocol] = []
    var statusTimer: Timer?
    var exposureTimer: DispatchSourceTimer?
    var intervalTimer: DispatchSourceTimer?
    var countdownTimer: Timer?
    var burstTimer: DispatchSourceTimer?
    var rackTimer: DispatchSourceTimer?
    var photoProcessors: [Int64: PhotoCaptureProcessor] = [:]
    let processorLock = NSLock()
    var outputsDelegatesSet = false
    var recordingStart: Date?
    var pausedAccumulated: TimeInterval = 0
    var pauseBegan: Date?
    var pendingRecordingStart = false
    var settingsCancellable: AnyCancellable?
    var lastSettings = CameraSettings()

    private let stateLock = NSLock()
    private var sharedRecorder: MovieRecorder?
    private var sharedStacker: FrameStacker?
    private var sharedCaptureAngle: CGFloat = 90
    private var sharedPreviewAngle: CGFloat = 90
    private var sharedIsFront = false
    private var sharedLogEncoded = false
    private var sharedScopesOn = false
    private var sharedFrameGrab: ((CVPixelBuffer) -> Void)?
    private var lastStackProgress: CFTimeInterval = 0

    var loopProgram: ExposureProgram = .auto
    var loopShutter: Double = 1.0 / 60
    var loopISO: Float = 100
    var loopBias: Float = 0
    var loopAutoMotion = false
    var loopFPS: Double = 30
    var loopISOLimit: Float = 0
    var cinematicEnabled = false
    var modeOnQueue: CaptureMode = .photo
    var burstShots = 0
    var aeLockSnapshot = false

    @Published var authorization: AuthState = .unknown
    @Published var micAuthorized = false
    @Published var isRunning = false
    @Published var lenses: [LensOption] = []
    @Published var currentLens: LensOption? = nil
    @Published var capabilities = Capabilities()
    @Published var displayZoom: CGFloat = 1
    @Published var iso: Float = 100
    @Published var exposureSeconds: Double = 1.0 / 60
    @Published var lensPosition: Float = 0.5
    @Published var exposureOffset: Float = 0
    @Published var temperature: Float = 5500
    @Published var tint: Float = 0
    @Published var program: ExposureProgram = .auto
    @Published var exposureBias: Float = 0
    @Published var manualISO: Float = 100
    @Published var manualShutter: Double = 1.0 / 60
    @Published var manualFocusEnabled = false
    @Published var manualFocusValue: Float = 0.5
    @Published var whiteBalance: WhiteBalancePreset = .auto
    @Published var customKelvin: Float = 5500
    @Published var customTint: Float = 0
    @Published var aeLocked = false
    @Published var afLocked = false
    @Published var isRecording = false
    @Published var isPaused = false
    @Published var recordingTime: TimeInterval = 0
    @Published var isCapturing = false
    @Published var captureProgress: Double = 0
    @Published var countdown: Int = 0
    @Published var lastThumbnail: UIImage? = nil
    @Published var toast: CaptureToast? = nil
    @Published var audioLevels: [Float] = []
    @Published var ndSuggestion: String? = nil
    @Published var freeSpaceGB: Double = 0
    @Published var thermalWarning: String? = nil
    @Published var activeFormatLabel = ""
    @Published var activeFPS: Double = 30
    @Published var bufferSize: CGSize = CGSize(width: 4032, height: 3024)
    @Published var scope = ScopeData.empty
    @Published var cinematicActive = false
    @Published var apertureRange: ClosedRange<Float>? = nil
    @Published var simulatedAperture: Float = 0
    @Published var rackA: Float? = nil
    @Published var rackB: Float? = nil
    @Published var shutterFlash = false
    @Published var batteryLevel: Float = 1
    @Published var burstCount = 0
    @Published var processingCount = 0
    @Published var flashMode: FlashSetting = .off
    @Published var isFrontCamera = false

    init(settings: SettingsStore, compose: ComposeController, motion: MotionMonitor) {
        self.settings = settings
        self.compose = compose
        self.motion = motion
        let captureSession = AVCaptureSession()
        self.session = captureSession
        previewLayer = AVCaptureVideoPreviewLayer(session: captureSession)
        super.init()
        previewLayer.videoGravity = .resizeAspectFill
        lenses = DeviceCatalog.discoverLenses()
        currentLens = lenses.first
        lastSettings = settings.value
        flashMode = settings.value.flash
        Haptics.enabled = settings.value.haptics
        scopeAnalyzer.onResult = { [weak self] data in
            DispatchQueue.main.async {
                guard let self else { return }
                self.scope = data
                if self.compose.stage == .ready {
                    self.compose.updateQualityTips(scope: data, iso: self.iso, shutter: self.exposureSeconds, shakiness: self.motion.shakiness, horizonDeviation: self.motion.levelDeviation)
                }
            }
        }
        compose.sceneEVProvider = { [weak self] in
            self?.sceneEV() ?? 10
        }
        compose.currentZoomProvider = { [weak self] in
            self?.displayZoom ?? 1
        }
        compose.maxZoomProvider = { [weak self] in
            self?.currentLens?.maxDisplayZoom ?? 10
        }
        compose.applyZoom = { [weak self] value in
            self?.setZoom(display: value, animated: true, rate: 3)
        }
        compose.applyLook = { [weak self] look in
            guard let self else { return nil }
            let previous = self.settings.value.lookID
            self.settings.update { s in
                s.lookID = look.id
                if look.suggestedGrain > 0 { s.grain = look.suggestedGrain }
                if look.suggestedHalation > 0 { s.halation = look.suggestedHalation }
            }
            return previous
        }
        compose.revertLook = { [weak self] id in
            self?.settings.update { $0.lookID = id }
        }
        settingsCancellable = settings.$value
            .removeDuplicates()
            .sink { [weak self] newValue in
                DispatchQueue.main.async {
                    self?.settingsChanged(to: newValue)
                }
            }
        observeNotifications()
        UIDevice.current.isBatteryMonitoringEnabled = true
    }

    var currentDevice: AVCaptureDevice? {
        videoInput?.device
    }

    var currentRecorder: MovieRecorder? {
        stateLock.lock()
        defer { stateLock.unlock() }
        return sharedRecorder
    }

    func setRecorder(_ recorder: MovieRecorder?) {
        stateLock.lock()
        sharedRecorder = recorder
        stateLock.unlock()
    }

    var currentStacker: FrameStacker? {
        stateLock.lock()
        defer { stateLock.unlock() }
        return sharedStacker
    }

    func setStacker(_ stacker: FrameStacker?) {
        stateLock.lock()
        sharedStacker = stacker
        stateLock.unlock()
    }

    var captureAngle: CGFloat {
        stateLock.lock()
        defer { stateLock.unlock() }
        return sharedCaptureAngle
    }

    var previewOrientation: CGImagePropertyOrientation {
        stateLock.lock()
        defer { stateLock.unlock() }
        return CameraEngine.orientation(angle: sharedPreviewAngle, mirrored: sharedIsFront)
    }

    func captureOrientation(mirrored: Bool) -> CGImagePropertyOrientation {
        stateLock.lock()
        defer { stateLock.unlock() }
        return CameraEngine.orientation(angle: sharedCaptureAngle, mirrored: mirrored)
    }

    var isFrontOnQueue: Bool {
        stateLock.lock()
        defer { stateLock.unlock() }
        return sharedIsFront
    }

    func requestFrameGrab(_ handler: @escaping (CVPixelBuffer) -> Void) {
        stateLock.lock()
        sharedFrameGrab = handler
        stateLock.unlock()
    }

    private func updateShared(_ change: () -> Void) {
        stateLock.lock()
        change()
        stateLock.unlock()
    }

    static func orientation(angle: CGFloat, mirrored: Bool) -> CGImagePropertyOrientation {
        let normalized = ((Int(angle.rounded()) % 360) + 360) % 360
        switch normalized {
        case 90: return mirrored ? .leftMirrored : .right
        case 180: return mirrored ? .downMirrored : .down
        case 270: return mirrored ? .rightMirrored : .left
        default: return mirrored ? .upMirrored : .up
        }
    }

    func sceneEV() -> Double {
        let aperture = Double(capabilities.lensAperture > 0 ? capabilities.lensAperture : 1.8)
        let t = max(exposureSeconds, 1e-6)
        let isoValue = Double(max(iso, 1))
        return log2(aperture * aperture / t) - log2(isoValue / 100)
    }

    func showToast(_ text: String, symbol: String = "info.circle") {
        DispatchQueue.main.async {
            self.toast = CaptureToast(text: text, symbol: symbol)
        }
    }

    func start() {
        switch AVCaptureDevice.authorizationStatus(for: .video) {
        case .authorized:
            authorization = .authorized
            requestMicrophoneIfNeeded()
            configureAndRun()
        case .notDetermined:
            AVCaptureDevice.requestAccess(for: .video) { granted in
                DispatchQueue.main.async {
                    self.authorization = granted ? .authorized : .denied
                    if granted {
                        self.requestMicrophoneIfNeeded()
                        self.configureAndRun()
                    }
                }
            }
        default:
            authorization = .denied
        }
        motion.start()
        startStatusTimer()
        MediaSaver.requestAuthorization { _ in }
    }

    func requestMicrophoneIfNeeded() {
        switch AVCaptureDevice.authorizationStatus(for: .audio) {
        case .authorized:
            micAuthorized = true
        case .notDetermined:
            AVCaptureDevice.requestAccess(for: .audio) { granted in
                DispatchQueue.main.async {
                    self.micAuthorized = granted
                    if granted && self.settings.value.mode.needsAudio {
                        self.reconfigure()
                    }
                }
            }
        default:
            micAuthorized = false
        }
    }

    func configureAndRun() {
        let snapshot = settings.value
        let lensID = resolvedLensID(for: snapshot)
        let mic = micAuthorized
        sessionQueue.async {
            self.applyConfiguration(snapshot, lensID: lensID, micAllowed: mic)
            if !self.session.isRunning {
                self.session.startRunning()
            }
            let running = self.session.isRunning
            DispatchQueue.main.async {
                self.isRunning = running
                self.applyControlState()
            }
        }
        if snapshot.geotag {
            location.start()
        }
    }

    func stop() {
        statusTimer?.invalidate()
        statusTimer = nil
        motion.stop()
        if isRecording {
            stopRecording()
        }
        sessionQueue.async {
            if self.session.isRunning {
                self.session.stopRunning()
            }
            DispatchQueue.main.async {
                self.isRunning = false
            }
        }
    }

    func resume() {
        guard authorization == .authorized else { return }
        motion.start()
        startStatusTimer()
        sessionQueue.async {
            if !self.session.isRunning {
                self.session.startRunning()
            }
            let running = self.session.isRunning
            DispatchQueue.main.async {
                self.isRunning = running
            }
        }
    }

    func reconfigure() {
        guard authorization == .authorized, !isRecording else { return }
        let snapshot = settings.value
        let lensID = resolvedLensID(for: snapshot)
        let mic = micAuthorized
        sessionQueue.async {
            self.applyConfiguration(snapshot, lensID: lensID, micAllowed: mic)
            DispatchQueue.main.async {
                self.applyControlState()
            }
        }
    }

    func resolvedLensID(for s: CameraSettings) -> String? {
        guard let lens = currentLens else { return lenses.first?.id }
        return lens.id
    }

    func selectLens(_ lens: LensOption) {
        guard !isRecording else { return }
        currentLens = lens
        isFrontCamera = lens.position == .front
        displayZoom = lens.isVirtual ? 1 : lens.displayMultiplier
        Haptics.click()
        reconfigure()
    }

    func flipCamera() {
        guard !isRecording else { return }
        let wantFront = currentLens?.position != .front
        if wantFront {
            if let front = lenses.first(where: { $0.position == .front }) {
                selectLens(front)
            }
        } else if let back = lenses.first(where: { $0.position == .back }) {
            selectLens(back)
        }
    }

    func settingsChanged(to newValue: CameraSettings) {
        let old = lastSettings
        lastSettings = newValue
        Haptics.enabled = newValue.haptics
        flashMode = newValue.flash
        if newValue.geotag != old.geotag {
            if newValue.geotag {
                location.start()
            } else {
                location.stop()
            }
        }
        let needsReconfig = newValue.sessionSignature != old.sessionSignature
        if needsReconfig {
            if newValue.mode != old.mode && compose.isActive && newValue.mode.isVideo {
                compose.stop()
            }
            reconfigure()
        } else {
            applyControlState()
        }
        if newValue.flash != old.flash {
            applyTorch()
        }
        if newValue.lowLightBoost != old.lowLightBoost || newValue.smoothAutofocus != old.smoothAutofocus || newValue.faceDrivenAF != old.faceDrivenAF {
            let snapshot = newValue
            sessionQueue.async {
                if let device = self.currentDevice {
                    self.applyDeviceDefaults(device, settings: snapshot)
                }
            }
        }
        if newValue.simulatedAperture != old.simulatedAperture {
            applySimulatedAperture(newValue.simulatedAperture)
        }
        updatePreviewState()
    }

    func updatePreviewState() {
        let s = settings.value
        let look = LookLibrary.look(id: s.lookID, imported: settings.importedLooks)
        let isLog = s.mode.isVideo && s.colorProfile.isLog
        let front = isFrontCamera
        frameStore.update { state in
            var effects = EffectSettings()
            effects.look = look
            effects.lookStrength = s.lookStrength
            effects.logInput = isLog
            effects.grain = s.grain
            effects.grainSize = s.grainSize
            effects.halation = s.halation
            effects.bloom = s.bloom
            effects.vignette = s.vignette
            effects.anamorphic = s.anamorphic.factor
            state.effects = effects
            state.showLook = effects.hasColorWork || s.anamorphic.factor != 1
            state.logViewAssist = isLog
            state.exposureAssist = s.exposureAssist
            state.zebraThreshold = s.zebraThreshold
            state.peaking = s.focusAssist.showsPeaking
            state.peakingColor = s.peakingColor
            state.peakingSensitivity = s.peakingSensitivity
            state.loupe = s.focusAssist.showsLoupe
            state.mirrored = front
        }
        updateShared {
            sharedLogEncoded = isLog
            sharedScopesOn = s.scope != .off || compose.isActive || s.exposureAssist != .off
        }
    }

    func applyConfiguration(_ s: CameraSettings, lensID: String?, micAllowed: Bool) {
        let mode = s.mode
        modeOnQueue = mode
        let devices = DeviceCatalog.allDevices()
        var device: AVCaptureDevice?
        if let lensID {
            device = AVCaptureDevice(uniqueID: lensID)
        }
        if device == nil {
            device = DeviceCatalog.preferredBackVirtual(in: devices) ?? DeviceCatalog.backWide(in: devices) ?? devices.first
        }
        guard let device else { return }

        session.beginConfiguration()
        session.automaticallyConfiguresCaptureDeviceForWideColor = !mode.isVideo
        if !mode.isVideo && session.canSetSessionPreset(.photo) {
            session.sessionPreset = .photo
        }

        var deviceChanged = false
        if videoInput?.device.uniqueID != device.uniqueID {
            let old = videoInput
            if let old {
                session.removeInput(old)
            }
            if let input = try? AVCaptureDeviceInput(device: device), session.canAddInput(input) {
                session.addInput(input)
                videoInput = input
                deviceChanged = true
            } else if let old, session.canAddInput(old) {
                session.addInput(old)
            }
        }
        guard let activeDevice = videoInput?.device else {
            session.commitConfiguration()
            return
        }

        let conformSlowMo = mode == .slowMotion && s.slowMoPlayback != .native
        let wantsAudio = micAllowed && ((mode.needsAudio && !conformSlowMo) || (mode == .photo && s.livePhoto))
        if wantsAudio && audioInput == nil, let mic = AVCaptureDevice.default(for: .audio), let input = try? AVCaptureDeviceInput(device: mic), session.canAddInput(input) {
            session.addInput(input)
            audioInput = input
        } else if !wantsAudio, let existing = audioInput {
            session.removeInput(existing)
            audioInput = nil
        }
        if let audioInput {
            configureAudioInput(audioInput, settings: s)
        }

        if !mode.isVideo {
            if !session.outputs.contains(photoOutput), session.canAddOutput(photoOutput) {
                session.addOutput(photoOutput)
            }
        } else if session.outputs.contains(photoOutput) {
            session.removeOutput(photoOutput)
        }
        if !session.outputs.contains(videoOutput), session.canAddOutput(videoOutput) {
            session.addOutput(videoOutput)
        }
        if !outputsDelegatesSet {
            videoOutput.setSampleBufferDelegate(self, queue: videoQueue)
            audioOutput.setSampleBufferDelegate(self, queue: audioQueue)
            outputsDelegatesSet = true
        }
        let wantsAudioOutput = audioInput != nil && mode.isVideo
        if wantsAudioOutput && !session.outputs.contains(audioOutput) && session.canAddOutput(audioOutput) {
            session.addOutput(audioOutput)
        } else if !wantsAudioOutput && session.outputs.contains(audioOutput) {
            session.removeOutput(audioOutput)
        }

        if mode.isVideo {
            applyVideoFormat(activeDevice, settings: s, mode: mode)
        } else {
            resetFrameDurations(activeDevice)
        }

        configureCinematic(device: activeDevice, settings: s, mode: mode)

        videoOutput.alwaysDiscardsLateVideoFrames = !mode.isVideo
        videoOutput.automaticallyConfiguresOutputBufferDimensions = false
        videoOutput.deliversPreviewSizedOutputBuffers = mode == .photo || mode == .portrait
        let available = videoOutput.availableVideoPixelFormatTypes
        let native = CMFormatDescriptionGetMediaSubType(activeDevice.activeFormat.formatDescription)
        var pixelFormat: OSType = kCVPixelFormatType_420YpCbCr8BiPlanarFullRange
        if available.contains(native) {
            pixelFormat = native
        } else if !available.contains(pixelFormat), let first = available.first {
            pixelFormat = first
        }
        videoOutput.videoSettings = [kCVPixelBufferPixelFormatTypeKey as String: pixelFormat]

        if let connection = videoOutput.connection(with: .video) {
            if connection.isVideoRotationAngleSupported(0) {
                connection.videoRotationAngle = 0
            }
            if connection.isVideoMirroringSupported {
                connection.automaticallyAdjustsVideoMirroring = false
                connection.isVideoMirrored = false
            }
            if connection.isVideoStabilizationSupported {
                let format = activeDevice.activeFormat
                var stabilization: AVCaptureVideoStabilizationMode = .off
                if mode.isVideo {
                    if s.stabilization == .auto {
                        stabilization = .auto
                    } else if format.isVideoStabilizationModeSupported(s.stabilization.avMode) {
                        stabilization = s.stabilization.avMode
                    } else if s.stabilization != .off && format.isVideoStabilizationModeSupported(.standard) {
                        stabilization = .standard
                    }
                }
                connection.preferredVideoStabilizationMode = stabilization
            }
        }

        session.commitConfiguration()
        if !mode.isVideo {
            configurePhotoOutput(activeDevice, settings: s, mode: mode)
        }

        applyDeviceDefaults(activeDevice, settings: s)
        configureSessionControls(device: activeDevice)

        let caps = DeviceCatalog.capabilities(for: activeDevice, photoOutput: photoOutput, profile: s.colorProfile)
        let dims = CMVideoFormatDescriptionGetDimensions(activeDevice.activeFormat.formatDescription)
        let fps = 1 / max(CMTimeGetSeconds(activeDevice.activeVideoMinFrameDuration), 0.001)
        let front = activeDevice.position == .front
        let lensOption = DeviceCatalog.makeLens(for: activeDevice, reference: DeviceCatalog.backWide(in: devices))
        let zoom = activeDevice.videoZoomFactor * lensOption.displayMultiplier
        var label = ""
        if mode.isVideo {
            let res = VideoResolution(width: Int(dims.width), height: Int(dims.height))
            label = "\(res.label) · \(Fmt.fps(fps)) · \(s.codec.shortTitle) · \(s.colorProfile.shortTitle)"
        } else {
            let maxDims = photoOutput.maxPhotoDimensions
            label = "\(s.photoFormat.title) · \(Fmt.megapixels(maxDims))"
        }
        updateShared {
            sharedIsFront = front
        }
        let changed = deviceChanged
        let formatLabel = label
        DispatchQueue.main.async {
            self.capabilities = caps
            self.bufferSize = CGSize(width: CGFloat(dims.width), height: CGFloat(dims.height))
            self.activeFPS = fps
            self.activeFormatLabel = formatLabel
            self.isFrontCamera = front
            self.displayZoom = zoom
            if let index = self.lenses.firstIndex(where: { $0.id == lensOption.id }) {
                self.lenses[index] = lensOption
            }
            self.currentLens = lensOption
            if changed {
                self.setupRotationCoordinator(for: activeDevice)
            }
            self.updatePreviewState()
        }
    }

    func configureAudioInput(_ input: AVCaptureDeviceInput, settings s: CameraSettings) {
        if #available(iOS 18.0, *) {
            if s.stereoAudio && input.isMultichannelAudioModeSupported(.stereo) {
                input.multichannelAudioMode = .stereo
                if input.isWindNoiseRemovalSupported {
                    input.isWindNoiseRemovalEnabled = s.windNoiseReduction
                }
            } else if input.isMultichannelAudioModeSupported(.none) {
                input.multichannelAudioMode = .none
            }
        }
    }

    func resetFrameDurations(_ device: AVCaptureDevice) {
        do {
            try device.lockForConfiguration()
            device.activeVideoMinFrameDuration = .invalid
            device.activeVideoMaxFrameDuration = .invalid
            device.unlockForConfiguration()
        } catch {}
    }

    func videoTarget(for mode: CaptureMode, settings s: CameraSettings) -> (VideoResolution, Double) {
        switch mode {
        case .cinema: return (s.cinemaResolution, s.cinemaFPS)
        case .slowMotion: return (s.slowMoResolution, s.slowMoFPS)
        case .timelapse: return (s.timelapseResolution, 30)
        default: return (s.videoResolution, s.videoFPS)
        }
    }

    static func frameDuration(for fps: Double, format: AVCaptureDevice.Format) -> CMTime? {
        for range in format.videoSupportedFrameRateRanges where fps >= range.minFrameRate - 0.01 && fps <= range.maxFrameRate + 0.01 {
            if abs(fps - range.maxFrameRate) < 0.5 {
                return range.minFrameDuration
            }
            if abs(fps - range.minFrameRate) < 0.5 {
                return range.maxFrameDuration
            }
            return CMTime(value: 1000, timescale: CMTimeScale((fps * 1000).rounded()))
        }
        return nil
    }

    func applyVideoFormat(_ device: AVCaptureDevice, settings s: CameraSettings, mode: CaptureMode) {
        let (resolution, fps) = videoTarget(for: mode, settings: s)
        let wantCinematic = mode == .cinema && s.cinematicVideo
        var info = DeviceCatalog.bestFormat(for: device, resolution: resolution, fps: fps, profile: s.colorProfile, wantCinematic: wantCinematic)
        var profile = s.colorProfile
        if info == nil {
            profile = .standard
            info = DeviceCatalog.bestFormat(for: device, resolution: resolution, fps: fps, profile: .standard, wantCinematic: wantCinematic)
        }
        var targetFPS = fps
        if info == nil {
            let fallbackFPS = DeviceCatalog.standardFrameRates.filter { $0 <= fps }.reversed()
            for candidate in fallbackFPS {
                if let found = DeviceCatalog.bestFormat(for: device, resolution: resolution, fps: candidate, profile: .standard, wantCinematic: false) {
                    info = found
                    targetFPS = candidate
                    profile = .standard
                    break
                }
            }
        }
        guard let info else { return }
        if !info.supports(fps: targetFPS) {
            targetFPS = min(targetFPS, info.maxFPS)
        }
        do {
            try device.lockForConfiguration()
            device.activeFormat = info.format
            if let duration = CameraEngine.frameDuration(for: targetFPS, format: info.format) {
                device.activeVideoMinFrameDuration = duration
                device.activeVideoMaxFrameDuration = duration
            }
            if let space = profile.captureColorSpace, info.colorSpaces.contains(space) {
                device.activeColorSpace = space
            } else if let space = ColorProfile.standard.captureColorSpace, info.colorSpaces.contains(space) {
                device.activeColorSpace = space
            }
            device.unlockForConfiguration()
        } catch {
            showToast("Could not apply the video format", symbol: "exclamationmark.triangle")
        }
        if profile != s.colorProfile {
            showToast("\(s.colorProfile.title) is not available here, using SDR", symbol: "exclamationmark.triangle")
        }
        loopFPS = targetFPS
    }

    func configurePhotoOutput(_ device: AVCaptureDevice, settings s: CameraSettings, mode: CaptureMode) {
        photoOutput.maxPhotoQualityPrioritization = .quality
        if photoOutput.isAppleProRAWSupported {
            photoOutput.isAppleProRAWEnabled = s.photoFormat.wantsProRAW
        }
        let dims = device.activeFormat.supportedMaxPhotoDimensions
        let target = s.photoResolution.targetPixels
        let area: (CMVideoDimensions) -> Int = { Int($0.width) * Int($0.height) }
        let fitting = dims.filter { area($0) <= target }
        if let chosen = fitting.max(by: { area($0) < area($1) }) ?? dims.min(by: { area($0) < area($1) }) {
            photoOutput.maxPhotoDimensions = chosen
        }
        if photoOutput.isLivePhotoCaptureSupported {
            photoOutput.isLivePhotoCaptureEnabled = s.livePhoto && mode == .photo && !s.photoFormat.wantsRAW
        }
        if #available(iOS 17.0, *) {
            if photoOutput.isResponsiveCaptureSupported {
                photoOutput.isResponsiveCaptureEnabled = true
            }
            if photoOutput.isFastCapturePrioritizationSupported {
                photoOutput.isFastCapturePrioritizationEnabled = s.drive == .burst
            }
        }
    }

    func applyDeviceDefaults(_ device: AVCaptureDevice, settings s: CameraSettings) {
        do {
            try device.lockForConfiguration()
            if device.isLowLightBoostSupported {
                device.automaticallyEnablesLowLightBoostWhenAvailable = s.lowLightBoost
            }
            if device.isSmoothAutoFocusSupported {
                device.isSmoothAutoFocusEnabled = s.smoothAutofocus && s.mode.isVideo
            }
            if device.isFaceDrivenAutoFocusEnabled != s.faceDrivenAF || device.automaticallyAdjustsFaceDrivenAutoFocusEnabled {
                device.automaticallyAdjustsFaceDrivenAutoFocusEnabled = false
                device.isFaceDrivenAutoFocusEnabled = s.faceDrivenAF
                device.automaticallyAdjustsFaceDrivenAutoExposureEnabled = false
                device.isFaceDrivenAutoExposureEnabled = s.faceDrivenAF
            }
            device.isSubjectAreaChangeMonitoringEnabled = true
            if device.isVirtualDevice && device.primaryConstituentDeviceSwitchingBehavior != .unsupported {
                let behavior: AVCaptureDevice.PrimaryConstituentDeviceSwitchingBehavior = s.lockLens ? .locked : (s.autoMacro ? .auto : .restricted)
                device.setPrimaryConstituentDeviceSwitchingBehavior(behavior, restrictedSwitchingBehaviorConditions: behavior == .restricted ? [.videoZoomChanged] : [])
            }
            device.unlockForConfiguration()
        } catch {}
    }

    func configureCinematic(device: AVCaptureDevice, settings s: CameraSettings, mode: CaptureMode) {
        var active = false
        var range: ClosedRange<Float>?
        if #available(iOS 26.0, *) {
            let want = mode == .cinema && s.cinematicVideo
            if let input = videoInput {
                if want && input.isCinematicVideoCaptureSupported {
                    if metadataOutput == nil {
                        let output = AVCaptureMetadataOutput()
                        if session.canAddOutput(output) {
                            session.addOutput(output)
                            metadataOutput = output
                        }
                    }
                    if let output = metadataOutput {
                        input.isCinematicVideoCaptureEnabled = true
                        output.metadataObjectTypes = output.requiredMetadataObjectTypesForCinematicVideoCapture
                        active = true
                        let format = device.activeFormat
                        if format.minSimulatedAperture > 0 && format.maxSimulatedAperture > format.minSimulatedAperture {
                            range = format.minSimulatedAperture...format.maxSimulatedAperture
                            let desired = s.simulatedAperture > 0 ? s.simulatedAperture : format.defaultSimulatedAperture
                            input.simulatedAperture = min(max(desired, format.minSimulatedAperture), format.maxSimulatedAperture)
                        }
                    }
                } else {
                    if input.isCinematicVideoCaptureEnabled {
                        input.isCinematicVideoCaptureEnabled = false
                    }
                    if let output = metadataOutput {
                        session.removeOutput(output)
                        metadataOutput = nil
                    }
                }
            }
        }
        cinematicEnabled = active
        let current = videoInput
        let isActive = active
        let apertures = range
        DispatchQueue.main.async {
            self.cinematicActive = isActive
            self.apertureRange = apertures
            if #available(iOS 26.0, *), let current, isActive {
                self.simulatedAperture = current.simulatedAperture
            }
        }
    }

    func applySimulatedAperture(_ value: Float) {
        guard !isRecording else { return }
        sessionQueue.async {
            if #available(iOS 26.0, *), self.cinematicEnabled, let input = self.videoInput {
                let format = input.device.activeFormat
                guard format.minSimulatedAperture > 0 else { return }
                let clamped = min(max(value, format.minSimulatedAperture), format.maxSimulatedAperture)
                input.simulatedAperture = clamped
                DispatchQueue.main.async {
                    self.simulatedAperture = clamped
                }
            }
        }
    }

    func configureSessionControls(device: AVCaptureDevice) {
        guard #available(iOS 18.0, *) else { return }
        guard session.supportsControls else { return }
        session.beginConfiguration()
        for control in session.controls {
            session.removeControl(control)
        }
        session.setControlsDelegate(self, queue: sessionQueue)
        let zoom = AVCaptureSystemZoomSlider(device: device)
        if session.canAddControl(zoom) {
            session.addControl(zoom)
        }
        let bias = AVCaptureSystemExposureBiasSlider(device: device)
        if session.canAddControl(bias) {
            session.addControl(bias)
        }
        let looks = LookLibrary.all.prefix(12)
        let picker = AVCaptureIndexPicker("Look", symbolName: "camera.filters", localizedIndexTitles: looks.map { $0.name })
        picker.setActionQueue(DispatchQueue.main) { [weak self] index in
            guard let self, index >= 0, index < looks.count else { return }
            let look = looks[looks.startIndex + index]
            self.settings.update { $0.lookID = look.id }
        }
        if session.canAddControl(picker) {
            session.addControl(picker)
        }
        session.commitConfiguration()
    }

    func setupRotationCoordinator(for device: AVCaptureDevice) {
        rotationObservations.removeAll()
        let coordinator = AVCaptureDevice.RotationCoordinator(device: device, previewLayer: previewLayer)
        rotationCoordinator = coordinator
        let previewObservation = coordinator.observe(\.videoRotationAngleForHorizonLevelPreview, options: [.initial, .new]) { [weak self] coordinator, _ in
            let angle = coordinator.videoRotationAngleForHorizonLevelPreview
            DispatchQueue.main.async {
                guard let self else { return }
                if let connection = self.previewLayer.connection, connection.isVideoRotationAngleSupported(angle) {
                    connection.videoRotationAngle = angle
                }
                self.updateShared {
                    self.sharedPreviewAngle = angle
                }
                let orientation = self.previewOrientation
                self.frameStore.update { $0.orientation = orientation }
            }
        }
        let captureObservation = coordinator.observe(\.videoRotationAngleForHorizonLevelCapture, options: [.initial, .new]) { [weak self] coordinator, _ in
            let angle = coordinator.videoRotationAngleForHorizonLevelCapture
            guard let self else { return }
            self.updateShared {
                self.sharedCaptureAngle = angle
            }
        }
        rotationObservations = [previewObservation, captureObservation]
    }

    func observeNotifications() {
        let center = NotificationCenter.default
        notificationTokens.append(center.addObserver(forName: AVCaptureSession.runtimeErrorNotification, object: session, queue: .main) { [weak self] _ in
            guard let self else { return }
            self.showToast("Camera restarted after an error", symbol: "arrow.clockwise")
            self.sessionQueue.async {
                self.session.startRunning()
            }
        })
        notificationTokens.append(center.addObserver(forName: AVCaptureSession.wasInterruptedNotification, object: session, queue: .main) { [weak self] _ in
            guard let self else { return }
            if self.isRecording {
                self.stopRecording()
            }
        })
        notificationTokens.append(center.addObserver(forName: AVCaptureDevice.subjectAreaDidChangeNotification, object: nil, queue: .main) { [weak self] _ in
            guard let self else { return }
            if !self.afLocked && !self.manualFocusEnabled {
                self.resetFocusExposurePoint()
            }
        })
        notificationTokens.append(center.addObserver(forName: ProcessInfo.thermalStateDidChangeNotification, object: nil, queue: .main) { [weak self] _ in
            guard let self else { return }
            switch ProcessInfo.processInfo.thermalState {
            case .serious:
                self.thermalWarning = "Device is hot, frame rate may drop"
            case .critical:
                self.thermalWarning = "Device is overheating, recording may stop"
            default:
                self.thermalWarning = nil
            }
        })
    }

    func startStatusTimer() {
        statusTimer?.invalidate()
        let timer = Timer(timeInterval: 0.1, repeats: true) { [weak self] _ in
            self?.pollStatus()
        }
        RunLoop.main.add(timer, forMode: .common)
        statusTimer = timer
        freeSpaceGB = Double(StorageInfo.freeBytes()) / 1_000_000_000
    }

    func pollStatus() {
        guard let device = currentDevice else { return }
        let newISO = device.iso
        if abs(newISO - iso) > 0.5 { iso = newISO }
        let seconds = CMTimeGetSeconds(device.exposureDuration)
        if seconds.isFinite && abs(seconds - exposureSeconds) > exposureSeconds * 0.01 { exposureSeconds = seconds }
        let position = device.lensPosition
        if abs(position - lensPosition) > 0.002 { lensPosition = position }
        let offset = device.exposureTargetOffset
        if offset.isFinite && abs(offset - exposureOffset) > 0.02 { exposureOffset = offset }
        let gains = device.deviceWhiteBalanceGains
        if gains.redGain >= 1 && gains.greenGain >= 1 && gains.blueGain >= 1 {
            let values = device.temperatureAndTintValues(for: gains)
            if values.temperature.isFinite && abs(values.temperature - temperature) > 20 { temperature = values.temperature }
            if values.tint.isFinite && abs(values.tint - tint) > 0.5 { tint = values.tint }
        }
        if let lens = currentLens {
            let zoom = device.videoZoomFactor * lens.displayMultiplier
            if abs(zoom - displayZoom) > 0.01 { displayZoom = zoom }
        }
        if isRecording {
            if let start = recordingStart {
                var elapsed = Date().timeIntervalSince(start) - pausedAccumulated
                if let pauseBegan {
                    elapsed -= Date().timeIntervalSince(pauseBegan)
                }
                recordingTime = max(elapsed, 0)
            }
            if let connection = audioOutput.connection(with: .audio) {
                let levels = connection.audioChannels.map { $0.averagePowerLevel }
                audioLevels = levels
            }
        } else if settings.value.audioMeters && settings.value.mode.needsAudio, let connection = audioOutput.connection(with: .audio) {
            audioLevels = connection.audioChannels.map { $0.averagePowerLevel }
        } else if !audioLevels.isEmpty {
            audioLevels = []
        }
        let battery = UIDevice.current.batteryLevel
        if battery >= 0 && abs(battery - batteryLevel) > 0.01 { batteryLevel = battery }
        if let stacker = currentStacker {
            captureProgress = stacker.progress
        }
    }
}

extension CameraEngine: AVCaptureVideoDataOutputSampleBufferDelegate, AVCaptureAudioDataOutputSampleBufferDelegate {
    func captureOutput(_ output: AVCaptureOutput, didOutput sampleBuffer: CMSampleBuffer, from connection: AVCaptureConnection) {
        if output === audioOutput {
            currentRecorder?.appendAudio(sampleBuffer)
            return
        }
        guard let pixelBuffer = sampleBuffer.imageBuffer else { return }
        stateLock.lock()
        let recorder = sharedRecorder
        let stacker = sharedStacker
        let grab = sharedFrameGrab
        sharedFrameGrab = nil
        let log = sharedLogEncoded
        let scopesOn = sharedScopesOn
        let orientation = CameraEngine.orientation(angle: sharedPreviewAngle, mirrored: sharedIsFront)
        stateLock.unlock()

        recorder?.appendVideo(sampleBuffer)
        if let stacker, !stacker.isComplete {
            stacker.add(pixelBuffer)
            if stacker.isComplete {
                finishStack(stacker)
            }
        }
        if let grab {
            grab(pixelBuffer)
        }
        frameStore.push(pixelBuffer, time: sampleBuffer.presentationTimeStamp, logEncoded: log)
        if scopesOn {
            scopeAnalyzer.submit(pixelBuffer, orientation: orientation, logEncoded: log)
        }
        compose.handle(buffer: pixelBuffer, orientation: orientation)
    }
}

@available(iOS 18.0, *)
extension CameraEngine: AVCaptureSessionControlsDelegate {
    func sessionControlsDidBecomeActive(_ session: AVCaptureSession) {}

    func sessionControlsWillEnterFullscreenAppearance(_ session: AVCaptureSession) {}

    func sessionControlsWillExitFullscreenAppearance(_ session: AVCaptureSession) {}

    func sessionControlsDidBecomeInactive(_ session: AVCaptureSession) {}
}
