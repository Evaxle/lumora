import AVFoundation
import CoreImage
import Foundation
import ImageIO
import UIKit

extension CameraEngine {
    func photoEffects(_ s: CameraSettings) -> EffectSettings {
        var effects = EffectSettings()
        effects.look = LookLibrary.look(id: s.lookID, imported: settings.importedLooks)
        effects.lookStrength = s.lookStrength
        effects.grain = s.grain
        effects.grainSize = s.grainSize
        effects.halation = s.halation
        effects.bloom = s.bloom
        effects.vignette = s.vignette
        effects.dateStamp = s.dateStamp ? DateStampConfig(color: s.dateStampColor, format: s.dateStampFormat, date: Date()) : nil
        effects.cropAspect = s.aspect.isNative ? nil : s.aspect
        effects.anamorphic = s.anamorphic.factor
        return effects
    }

    func videoEffects(_ s: CameraSettings) -> EffectSettings {
        var effects = photoEffects(s)
        effects.cropAspect = nil
        effects.anamorphic = 1
        let isSixteenNine = s.aspect == .r16x9 || s.aspect.isNative
        effects.letterboxAspect = s.letterboxBurnIn && !isSixteenNine ? s.aspect : nil
        if !s.bakeLookIntoVideo {
            effects.look = .natural
            effects.grain = 0
            effects.halation = 0
            effects.bloom = 0
            effects.vignette = 0
        }
        return effects
    }

    func shutterTapped() {
        if countdown > 0 {
            cancelCountdown()
            return
        }
        if intervalTimer != nil {
            stopInterval()
            return
        }
        if currentStacker != nil {
            return
        }
        let s = settings.value
        if s.mode.isVideo {
            if isRecording {
                stopRecording()
                return
            }
            if s.timer != .off {
                startCountdown(seconds: s.timer.rawValue) { [weak self] in
                    self?.startRecording()
                }
            } else {
                startRecording()
            }
            return
        }
        if s.timer != .off {
            startCountdown(seconds: s.timer.rawValue) { [weak self] in
                self?.performStillAction()
            }
        } else {
            performStillAction()
        }
    }

    func performStillAction() {
        let s = settings.value
        switch s.mode {
        case .night:
            startStack(style: .alignedNight, frames: s.nightFrames.rawValue, duration: nil)
        case .longExposure:
            startStack(style: s.stackStyle, frames: 9999, duration: s.longExposure.seconds)
        default:
            switch s.drive {
            case .single, .burst:
                capturePhoto(settings: s, bracket: false)
            case .bracket3, .bracket5:
                capturePhoto(settings: s, bracket: true)
            case .interval:
                startInterval(settings: s)
            }
        }
    }

    func startCountdown(seconds: Int, action: @escaping () -> Void) {
        countdownTimer?.invalidate()
        countdown = seconds
        Haptics.tap()
        let timer = Timer(timeInterval: 1, repeats: true) { [weak self] timer in
            guard let self else {
                timer.invalidate()
                return
            }
            self.countdown -= 1
            if self.countdown <= 0 {
                timer.invalidate()
                self.countdownTimer = nil
                self.countdown = 0
                action()
            } else {
                Haptics.click()
            }
        }
        RunLoop.main.add(timer, forMode: .common)
        countdownTimer = timer
    }

    func cancelCountdown() {
        countdownTimer?.invalidate()
        countdownTimer = nil
        countdown = 0
        showToast("Timer cancelled", symbol: "timer")
    }

    func chooseRawType(proRAW: Bool) -> OSType? {
        let types = photoOutput.availableRawPhotoPixelFormatTypes
        if proRAW {
            return types.first { AVCapturePhotoOutput.isAppleProRAWPixelFormat($0) }
        }
        return types.first { AVCapturePhotoOutput.isBayerRAWPixelFormat($0) }
    }

    func processedCodecFormat(_ s: CameraSettings) -> [String: Any] {
        let codecs = photoOutput.availablePhotoCodecTypes
        if s.photoFormat == .jpeg || !codecs.contains(.hevc) {
            return [AVVideoCodecKey: AVVideoCodecType.jpeg, AVVideoCompressionPropertiesKey: [AVVideoQualityKey: s.jpegQuality]]
        }
        return [AVVideoCodecKey: AVVideoCodecType.hevc]
    }

    func makePhotoSettings(_ s: CameraSettings, device: AVCaptureDevice) -> (AVCapturePhotoSettings, String?) {
        var note: String?
        var photoSettings: AVCapturePhotoSettings
        var isBayer = false
        var isRaw = false
        if s.photoFormat.wantsRAW, let rawType = chooseRawType(proRAW: s.photoFormat.wantsProRAW) {
            let bayer = AVCapturePhotoOutput.isBayerRAWPixelFormat(rawType)
            if bayer && abs(device.videoZoomFactor - 1) > 0.001 {
                photoSettings = AVCapturePhotoSettings(format: processedCodecFormat(s))
                note = "RAW needs 1× zoom on this lens, saved HEIF"
            } else {
                isBayer = bayer
                isRaw = true
                if s.photoFormat.wantsProcessedCompanion {
                    photoSettings = AVCapturePhotoSettings(rawPixelFormatType: rawType, processedFormat: processedCodecFormat(s))
                } else {
                    photoSettings = AVCapturePhotoSettings(rawPixelFormatType: rawType)
                }
            }
        } else {
            if s.photoFormat.wantsRAW {
                note = "RAW is not supported on this lens, saved HEIF"
            }
            photoSettings = AVCapturePhotoSettings(format: processedCodecFormat(s))
        }
        photoSettings.maxPhotoDimensions = photoOutput.maxPhotoDimensions
        let maxPriority = photoOutput.maxPhotoQualityPrioritization
        var priority = s.qualityPriority.avValue
        if s.drive == .burst {
            priority = .speed
        }
        if priority.rawValue > maxPriority.rawValue {
            priority = maxPriority
        }
        photoSettings.photoQualityPrioritization = isBayer ? .speed : priority
        let flash = s.flash.avMode
        if photoOutput.supportedFlashModes.contains(flash) {
            photoSettings.flashMode = flash
        }
        if #available(iOS 18.0, *) {
            if !s.shutterSound && photoOutput.isShutterSoundSuppressionSupported {
                photoSettings.isShutterSoundSuppressionEnabled = true
            }
        }
        if photoOutput.isLivePhotoCaptureEnabled && s.livePhoto && !isRaw && s.drive == .single {
            photoSettings.livePhotoMovieFileURL = StorageInfo.temporaryURL(extension: "mov")
        }
        return (photoSettings, note)
    }

    func makeBracketSettings(_ s: CameraSettings, device: AVCaptureDevice) -> AVCapturePhotoBracketSettings? {
        let desired = s.drive == .bracket5 ? 5 : 3
        let count = min(desired, photoOutput.maxBracketedCapturePhotoCount)
        guard count >= 2 else { return nil }
        let step = Float(s.bracketStep)
        var biases: [Float]
        if count >= 5 {
            biases = [-2 * step, -step, 0, step, 2 * step]
        } else if count >= 3 {
            biases = [-step, 0, step]
        } else {
            biases = [-step, step]
        }
        biases = biases.map { min(max($0, device.minExposureTargetBias), device.maxExposureTargetBias) }
        let bracketed = biases.map { AVCaptureAutoExposureBracketedStillImageSettings.autoExposureSettings(exposureTargetBias: $0) }
        let settings = AVCapturePhotoBracketSettings(rawPixelFormatType: 0, processedFormat: processedCodecFormat(s), bracketedSettings: bracketed)
        if photoOutput.isLensStabilizationDuringBracketedCaptureSupported {
            settings.isLensStabilizationEnabled = true
        }
        settings.maxPhotoDimensions = photoOutput.maxPhotoDimensions
        return settings
    }

    func capturePhoto(settings s: CameraSettings, bracket: Bool) {
        let effects = photoEffects(s)
        let angle = captureAngle
        let front = isFrontCamera
        let location = s.geotag ? self.location.lastLocation : nil
        let portrait = s.mode == .portrait ? s.portraitBlur : nil
        isCapturing = true
        sessionQueue.async {
            guard let device = self.currentDevice, self.session.outputs.contains(self.photoOutput) else {
                DispatchQueue.main.async { self.isCapturing = false }
                return
            }
            if let connection = self.photoOutput.connection(with: .video) {
                if connection.isVideoRotationAngleSupported(angle) {
                    connection.videoRotationAngle = angle
                }
                if connection.isVideoMirroringSupported {
                    connection.automaticallyAdjustsVideoMirroring = false
                    connection.isVideoMirrored = front && s.mirrorFront
                }
            }
            var photoSettings: AVCapturePhotoSettings
            var note: String?
            var isBracket = false
            if bracket, let bracketSettings = self.makeBracketSettings(s, device: device) {
                photoSettings = bracketSettings
                isBracket = true
            } else {
                let made = self.makePhotoSettings(s, device: device)
                photoSettings = made.0
                note = made.1
            }
            let job = PhotoJob(effects: effects, format: s.photoFormat, jpegQuality: s.jpegQuality, keepOriginal: s.keepOriginal, location: location, isBracket: isBracket, mergeHDR: s.mergeBracketHDR, portraitBlur: portrait, useAlbum: s.saveToAlbum)
            let processor = PhotoCaptureProcessor(uniqueID: photoSettings.uniqueID, job: job, processingQueue: self.processingQueue)
            processor.onWillCapture = { [weak self] in
                DispatchQueue.main.async {
                    self?.flashShutter()
                }
            }
            processor.onFinished = { [weak self] finished, thumbnail, message in
                guard let self else { return }
                self.processorLock.lock()
                self.photoProcessors[finished.uniqueID] = nil
                let remaining = self.photoProcessors.count
                self.processorLock.unlock()
                self.processingCount = remaining
                if let thumbnail {
                    self.lastThumbnail = thumbnail
                }
                if let message {
                    self.toast = CaptureToast(text: message, symbol: "info.circle")
                }
                if remaining == 0 {
                    self.isCapturing = false
                }
            }
            self.processorLock.lock()
            self.photoProcessors[photoSettings.uniqueID] = processor
            let pending = self.photoProcessors.count
            self.processorLock.unlock()
            DispatchQueue.main.async {
                self.processingCount = pending
            }
            if let note {
                self.showToast(note, symbol: "exclamationmark.triangle")
            }
            self.photoOutput.capturePhoto(with: photoSettings, delegate: processor)
        }
    }

    func flashShutter() {
        shutterFlash = true
        Haptics.shutter()
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.12) {
            self.shutterFlash = false
        }
    }

    func shutterPressBegan() {
        let s = settings.value
        guard !s.mode.isVideo, s.drive == .burst, burstTimer == nil else { return }
        burstShots = 0
        burstCount = 0
        let limit = max(s.burstLimit, 1)
        let timer = DispatchSource.makeTimerSource(queue: .main)
        timer.schedule(deadline: .now(), repeating: 0.12)
        timer.setEventHandler { [weak self] in
            guard let self else { return }
            guard self.burstShots < limit else {
                self.shutterPressEnded()
                return
            }
            self.processorLock.lock()
            let inFlight = self.photoProcessors.count
            self.processorLock.unlock()
            guard inFlight < 6 else { return }
            self.burstShots += 1
            self.burstCount = self.burstShots
            self.capturePhoto(settings: self.settings.value, bracket: false)
        }
        burstTimer = timer
        timer.resume()
    }

    func shutterPressEnded() {
        guard let timer = burstTimer else { return }
        timer.cancel()
        burstTimer = nil
        if burstShots > 0 {
            showToast("Burst: \(burstShots) photos", symbol: "square.stack.3d.down.right")
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.8) {
            self.burstCount = 0
        }
    }

    func startInterval(settings s: CameraSettings) {
        stopInterval()
        var shots = 0
        let total = max(s.intervalCount, 1)
        let timer = DispatchSource.makeTimerSource(queue: .main)
        timer.schedule(deadline: .now(), repeating: max(s.intervalSeconds, 0.5))
        timer.setEventHandler { [weak self] in
            guard let self else { return }
            shots += 1
            self.capturePhoto(settings: self.settings.value, bracket: false)
            self.captureProgress = Double(shots) / Double(total)
            if shots >= total {
                self.stopInterval()
                self.showToast("Interval complete: \(total) photos", symbol: "timer")
            }
        }
        intervalTimer = timer
        timer.resume()
        showToast("Interval: \(total) shots every \(Int(s.intervalSeconds))s", symbol: "timer")
    }

    func stopInterval() {
        intervalTimer?.cancel()
        intervalTimer = nil
        captureProgress = 0
    }

    var intervalRunning: Bool { intervalTimer != nil }

    func startStack(style: StackStyle, frames: Int, duration: Double?) {
        guard currentStacker == nil else { return }
        let s = settings.value
        let stacker = FrameStacker(style: style, frames: frames, duration: duration)
        stacker.orientation = captureOrientation(mirrored: false)
        stacker.mirrored = isFrontCamera && s.mirrorFront
        isCapturing = true
        captureProgress = 0
        Haptics.shutter()
        showToast(style == .alignedNight ? "Hold steady, stacking \(frames) frames" : "Exposing for \(Int(duration ?? 1))s, hold steady", symbol: "moon.stars")
        setStacker(stacker)
    }

    func cancelStack() {
        setStacker(nil)
        isCapturing = false
        captureProgress = 0
    }

    func finishStack(_ stacker: FrameStacker) {
        setStacker(nil)
        let s = lastSettings
        let effects = photoEffects(s)
        let location = s.geotag ? self.location.lastLocation : nil
        processingQueue.async {
            guard let result = stacker.result() else {
                DispatchQueue.main.async {
                    self.isCapturing = false
                    self.captureProgress = 0
                    self.toast = CaptureToast(text: "Stack failed", symbol: "exclamationmark.triangle")
                }
                return
            }
            let processed = ImagePipeline.shared.process(result, effects: effects, seed: CGFloat(stacker.framesAdded))
            let format: OutputImageFormat
            switch s.photoFormat {
            case .jpeg: format = .jpeg
            case .png: format = .png
            case .tiff: format = .tiff
            default: format = .heif
            }
            let properties: [String: Any] = [
                kCGImagePropertyExifDictionary as String: [
                    kCGImagePropertyExifUserComment as String: "Lumora \(stacker.style.title) · \(stacker.framesAdded) frames"
                ]
            ]
            let data = ImagePipeline.shared.encode(processed, format: format, quality: s.jpegQuality, properties: properties)
            let thumb = ImagePipeline.shared.thumbnail(from: processed, maxPixel: 240)
            if let data {
                MediaSaver.savePhoto(data: data, uti: format.uti, location: location, useAlbum: s.saveToAlbum) { _, _ in }
            }
            DispatchQueue.main.async {
                self.isCapturing = false
                self.captureProgress = 0
                if let thumb {
                    self.lastThumbnail = thumb
                }
                Haptics.success()
                self.toast = CaptureToast(text: "\(stacker.style.title) saved · \(stacker.framesAdded) frames", symbol: "checkmark.circle")
            }
        }
    }

    func startRecording() {
        guard !isRecording, currentRecorder == nil else { return }
        let s = settings.value
        let mode = s.mode
        let angle = captureAngle
        let fps = activeFPS
        let front = isFrontCamera
        let dims = bufferSize
        let location = s.geotag ? self.location.lastLocation : nil
        var effects = videoEffects(s)
        let isLog = s.colorProfile.isLog
        let isSDR = !s.colorProfile.isTenBit
        let mirror = front && s.mirrorFront
        let wantsLook = effects.hasColorWork
        var processing = isSDR && (wantsLook || effects.dateStamp != nil || effects.letterboxAspect != nil || mirror)
        if isLog && s.bakeLogToRec709 {
            processing = true
            effects.logInput = true
        }
        if !isSDR && !processing && (effects.dateStamp != nil || wantsLook) {
            showToast("Looks are preview-only in HDR/Log, recorded clean", symbol: "info.circle")
        }
        let rotated = Int(angle.rounded()) % 180 != 0
        let width = Int(dims.width)
        let height = Int(dims.height)
        let outputWidth = rotated ? height : width
        let outputHeight = rotated ? width : height
        var conform: Double = 1
        var playback = fps
        var interval: Double?
        if mode == .slowMotion, let target = s.slowMoPlayback.playbackFPS {
            conform = fps / target
            playback = target
        }
        if mode == .timelapse {
            interval = s.timelapseInterval.seconds
            playback = 30
        }
        let formatter = DateFormatter()
        formatter.dateFormat = "yyyyMMdd_HHmmss"
        let url = StorageInfo.recordingsDirectory.appendingPathComponent("Lumora_\(formatter.string(from: Date())).mov")
        let orientation = CameraEngine.orientation(angle: angle, mirrored: mirror)
        let transform = CGAffineTransform(rotationAngle: angle * CGFloat.pi / 180)
        let finalEffects = effects
        let isProcessing = processing
        let conformFactor = conform
        let playbackFPS = playback
        let timelapseInterval = interval
        isRecording = true
        recordingTime = 0
        pendingRecordingStart = true
        sessionQueue.async {
            var codec = s.codec
            let available = self.videoOutput.availableVideoCodecTypesForAssetWriter(writingTo: .mov)
            if !available.contains(codec.codecType) {
                codec = .hevc
                if !available.contains(AVVideoCodecType.hevc) {
                    codec = .h264
                }
                self.showToast("\(s.codec.title) is not supported here, using \(codec.title)", symbol: "exclamationmark.triangle")
            }
            let recommendedVideo = isProcessing ? nil : self.videoOutput.recommendedVideoSettings(forVideoCodecType: codec.codecType, assetWriterOutputFileType: .mov)
            let recommendedAudio: [String: Any]? = self.audioInput != nil ? self.audioOutput.recommendedAudioSettingsForAssetWriter(writingTo: .mov) : nil
            let config = RecorderConfiguration(
                url: url,
                codec: codec,
                bitrateMultiplier: s.bitrate.multiplier,
                captureFPS: fps,
                outputWidth: outputWidth,
                outputHeight: outputHeight,
                processing: isProcessing,
                transform: transform,
                conformFactor: conformFactor,
                timelapseInterval: timelapseInterval,
                playbackFPS: playbackFPS,
                audioEnabled: self.audioInput != nil,
                audioCodec: s.audioCodec,
                recommendedVideoSettings: recommendedVideo,
                recommendedAudioSettings: recommendedAudio,
                colorProfile: s.colorProfile,
                location: location
            )
            do {
                let recorder = try MovieRecorder(config: config)
                if isProcessing {
                    let fx = finalEffects
                    let log = isLog
                    recorder.processor = { buffer, time in
                        var image = log ? CIImage(cvPixelBuffer: buffer, options: [.colorSpace: NSNull()]) : CIImage(cvPixelBuffer: buffer)
                        image = image.oriented(orientation)
                        let extent = image.extent
                        image = image.transformed(by: CGAffineTransform(translationX: -extent.minX, y: -extent.minY))
                        if abs(extent.width - CGFloat(outputWidth)) > 1 || abs(extent.height - CGFloat(outputHeight)) > 1 {
                            let scale = max(CGFloat(outputWidth) / max(extent.width, 1), CGFloat(outputHeight) / max(extent.height, 1))
                            image = image.transformed(by: CGAffineTransform(scaleX: scale, y: scale))
                            let scaled = image.extent
                            image = image.transformed(by: CGAffineTransform(translationX: -scaled.minX - (scaled.width - CGFloat(outputWidth)) / 2, y: -scaled.minY - (scaled.height - CGFloat(outputHeight)) / 2))
                        }
                        var frameEffects = fx
                        if frameEffects.dateStamp != nil {
                            frameEffects.dateStamp?.date = Date()
                        }
                        let seed = CGFloat(time.value % 9973)
                        return ImagePipeline.shared.process(image, effects: frameEffects, seed: seed)
                    }
                }
                self.setRecorder(recorder)
                DispatchQueue.main.async {
                    self.recordingStart = Date()
                    self.pausedAccumulated = 0
                    self.pauseBegan = nil
                    self.isPaused = false
                    self.pendingRecordingStart = false
                    Haptics.shutter()
                    UIApplication.shared.isIdleTimerDisabled = true
                    self.applyTorch()
                    if s.lockFocusOnRecord && !self.afLocked {
                        self.toggleAFLock()
                    }
                }
            } catch {
                DispatchQueue.main.async {
                    self.isRecording = false
                    self.pendingRecordingStart = false
                    self.toast = CaptureToast(text: error.localizedDescription, symbol: "exclamationmark.triangle")
                }
            }
        }
    }

    func stopRecording() {
        guard let recorder = currentRecorder else {
            isRecording = false
            return
        }
        setRecorder(nil)
        isRecording = false
        isPaused = false
        recordingStart = nil
        UIApplication.shared.isIdleTimerDisabled = false
        Haptics.shutter()
        applyTorch()
        processingCount += 1
        let s = settings.value
        let location = s.geotag ? self.location.lastLocation : nil
        recorder.finish { [weak self] result in
            guard let self else { return }
            switch result {
            case .success(let url):
                self.makeVideoThumbnail(url: url) { image in
                    DispatchQueue.main.async {
                        if let image {
                            self.lastThumbnail = image
                        }
                    }
                    MediaSaver.saveVideo(url: url, location: location, useAlbum: s.saveToAlbum) { success, _ in
                        DispatchQueue.main.async {
                            self.processingCount = max(self.processingCount - 1, 0)
                            if success {
                                try? FileManager.default.removeItem(at: url)
                                self.toast = CaptureToast(text: "Video saved", symbol: "checkmark.circle")
                            } else {
                                self.toast = CaptureToast(text: "Saved to Files › Lumora › Recordings", symbol: "folder")
                            }
                        }
                    }
                }
            case .failure(let error):
                DispatchQueue.main.async {
                    self.processingCount = max(self.processingCount - 1, 0)
                    self.toast = CaptureToast(text: error.localizedDescription, symbol: "exclamationmark.triangle")
                }
            }
        }
    }

    func makeVideoThumbnail(url: URL, completion: @escaping (UIImage?) -> Void) {
        let generator = AVAssetImageGenerator(asset: AVURLAsset(url: url))
        generator.appliesPreferredTrackTransform = true
        generator.maximumSize = CGSize(width: 320, height: 320)
        generator.generateCGImageAsynchronously(for: .zero) { image, _, _ in
            completion(image.map { UIImage(cgImage: $0) })
        }
    }

    func togglePause() {
        guard isRecording, let recorder = currentRecorder else { return }
        if isPaused {
            recorder.resume()
            if let began = pauseBegan {
                pausedAccumulated += Date().timeIntervalSince(began)
            }
            pauseBegan = nil
            isPaused = false
        } else {
            recorder.pause()
            pauseBegan = Date()
            isPaused = true
        }
        Haptics.tap()
    }

    func grabStill() {
        let s = settings.value
        var effects = photoEffects(s)
        effects.anamorphic = 1
        let mirror = isFrontCamera && s.mirrorFront
        let orientation = captureOrientation(mirrored: mirror)
        let log = s.colorProfile.isLog && s.mode.isVideo
        let location = s.geotag ? self.location.lastLocation : nil
        if log {
            effects.logInput = true
        }
        requestFrameGrab { [weak self] buffer in
            guard let self else { return }
            var image = log ? CIImage(cvPixelBuffer: buffer, options: [.colorSpace: NSNull()]) : CIImage(cvPixelBuffer: buffer)
            image = image.oriented(orientation)
            let extent = image.extent
            image = image.transformed(by: CGAffineTransform(translationX: -extent.minX, y: -extent.minY))
            let rendered = ImagePipeline.shared.process(image, effects: effects, seed: 7)
            guard let cg = ImagePipeline.shared.photoContext.createCGImage(rendered, from: rendered.extent, format: .RGBA8, colorSpace: ImagePipeline.shared.displayP3) else { return }
            self.processingQueue.async {
                let still = CIImage(cgImage: cg)
                guard let data = ImagePipeline.shared.encode(still, format: .heif, quality: 0.92, properties: nil) else { return }
                MediaSaver.savePhoto(data: data, uti: OutputImageFormat.heif.uti, location: location, useAlbum: s.saveToAlbum) { _, _ in }
                let thumb = UIImage(cgImage: cg)
                DispatchQueue.main.async {
                    self.lastThumbnail = thumb
                    self.toast = CaptureToast(text: "Still frame saved", symbol: "camera")
                }
            }
        }
        flashShutter()
    }
}
