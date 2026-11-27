import AVFoundation
import Foundation
import UIKit

extension CameraEngine {
    func withLockedDevice(_ body: @escaping (AVCaptureDevice) -> Void) {
        sessionQueue.async {
            guard let device = self.currentDevice else { return }
            do {
                try device.lockForConfiguration()
                body(device)
                device.unlockForConfiguration()
            } catch {}
        }
    }

    func cinematicZoomRange(_ device: AVCaptureDevice) -> ClosedRange<CGFloat>? {
        if #available(iOS 26.0, *), cinematicEnabled {
            let format = device.activeFormat
            let low = format.videoMinZoomFactorForCinematicVideo
            let high = format.videoMaxZoomFactorForCinematicVideo
            if high > low {
                return low...high
            }
        }
        return nil
    }

    func setZoom(display: CGFloat, animated: Bool, rate: Float = 6) {
        guard let lens = currentLens else { return }
        let clamped = min(max(display, lens.minDisplayZoom), lens.maxDisplayZoom)
        let factor = clamped / max(lens.displayMultiplier, 0.01)
        if !animated {
            displayZoom = clamped
        }
        withLockedDevice { device in
            var target = min(max(factor, device.minAvailableVideoZoomFactor), device.maxAvailableVideoZoomFactor)
            if let range = self.cinematicZoomRange(device) {
                target = min(max(target, range.lowerBound), range.upperBound)
            }
            if animated {
                device.ramp(toVideoZoomFactor: target, withRate: rate)
            } else {
                if device.isRampingVideoZoom {
                    device.cancelVideoZoomRamp()
                }
                device.videoZoomFactor = target
            }
        }
    }

    func zoomRocker(speed: Float) {
        guard let lens = currentLens else { return }
        withLockedDevice { device in
            if abs(speed) < 0.05 {
                device.cancelVideoZoomRamp()
                return
            }
            let maxFactor = min(device.maxAvailableVideoZoomFactor, lens.maxDisplayZoom / max(lens.displayMultiplier, 0.01))
            let minFactor = device.minAvailableVideoZoomFactor
            let target = speed > 0 ? maxFactor : minFactor
            device.ramp(toVideoZoomFactor: target, withRate: abs(speed) * 4)
        }
    }

    func focus(at point: CGPoint, alsoExpose: Bool, lock: Bool) {
        let program = self.program
        let manualFocus = manualFocusEnabled
        afLocked = lock
        if !manualFocus {
            withLockedDevice { device in
                if #available(iOS 26.0, *), self.cinematicEnabled {
                    device.setCinematicVideoTrackingFocus(at: point, focusMode: lock ? .strong : .weak)
                } else {
                    if device.isFocusPointOfInterestSupported {
                        device.focusPointOfInterest = point
                    }
                    if device.isFocusModeSupported(.autoFocus) {
                        device.focusMode = .autoFocus
                    }
                }
                if alsoExpose && program == .auto && !self.aeLockedOnQueue {
                    if device.isExposurePointOfInterestSupported {
                        device.exposurePointOfInterest = point
                    }
                    if device.isExposureModeSupported(.continuousAutoExposure) {
                        device.exposureMode = .continuousAutoExposure
                    }
                }
            }
        } else if alsoExpose {
            expose(at: point)
        }
        Haptics.click()
    }

    func lockAEAF(at point: CGPoint) {
        focus(at: point, alsoExpose: true, lock: true)
        guard program == .auto else { return }
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.45) {
            if !self.aeLocked {
                self.toggleAELock()
            }
        }
    }

    func unlockAEAF() {
        afLocked = false
        if aeLocked {
            toggleAELock()
        }
        resetFocusExposurePoint()
    }

    var aeLockedOnQueue: Bool {
        loopProgram != .auto ? false : aeLockSnapshot
    }

    func expose(at point: CGPoint) {
        guard program == .auto else { return }
        withLockedDevice { device in
            if device.isExposurePointOfInterestSupported {
                device.exposurePointOfInterest = point
            }
            if device.isExposureModeSupported(.continuousAutoExposure) {
                device.exposureMode = .continuousAutoExposure
            }
        }
    }

    func resetFocusExposurePoint() {
        afLocked = false
        let program = self.program
        let manualFocus = manualFocusEnabled
        withLockedDevice { device in
            let center = CGPoint(x: 0.5, y: 0.5)
            let cinematic: Bool
            if #available(iOS 26.0, *) {
                cinematic = self.cinematicEnabled
            } else {
                cinematic = false
            }
            if !manualFocus && !cinematic {
                if device.isFocusPointOfInterestSupported {
                    device.focusPointOfInterest = center
                }
                if device.isFocusModeSupported(.continuousAutoFocus) {
                    device.focusMode = .continuousAutoFocus
                }
            }
            if program == .auto && !self.aeLockSnapshot {
                if device.isExposurePointOfInterestSupported {
                    device.exposurePointOfInterest = center
                }
                if device.isExposureModeSupported(.continuousAutoExposure) {
                    device.exposureMode = .continuousAutoExposure
                }
            }
        }
    }

    func toggleAELock() {
        aeLocked.toggle()
        aeLockSnapshot = aeLocked
        let locked = aeLocked
        let program = self.program
        guard program == .auto else { return }
        withLockedDevice { device in
            let mode: AVCaptureDevice.ExposureMode = locked ? .locked : .continuousAutoExposure
            if device.isExposureModeSupported(mode) {
                device.exposureMode = mode
            }
        }
        Haptics.tap()
        showToast(locked ? "AE locked" : "AE unlocked", symbol: locked ? "lock.fill" : "lock.open")
    }

    func toggleAFLock() {
        afLocked.toggle()
        let locked = afLocked
        withLockedDevice { device in
            if #available(iOS 26.0, *), self.cinematicEnabled {
                return
            }
            let mode: AVCaptureDevice.FocusMode = locked ? .locked : .continuousAutoFocus
            if device.isFocusModeSupported(mode) {
                device.focusMode = mode
            }
        }
        Haptics.tap()
        showToast(locked ? "AF locked" : "AF unlocked", symbol: locked ? "lock.fill" : "lock.open")
    }

    func setManualFocus(enabled: Bool, value: Float) {
        manualFocusEnabled = enabled
        manualFocusValue = value
        withLockedDevice { device in
            if #available(iOS 26.0, *), self.cinematicEnabled {
                return
            }
            if enabled {
                if device.isLockingFocusWithCustomLensPositionSupported {
                    device.setFocusModeLocked(lensPosition: min(max(value, 0), 1), completionHandler: nil)
                }
            } else if device.isFocusModeSupported(.continuousAutoFocus) {
                device.focusMode = .continuousAutoFocus
            }
        }
    }

    func markRackPoint(isA: Bool) {
        let value = manualFocusEnabled ? manualFocusValue : lensPosition
        if isA {
            rackA = value
        } else {
            rackB = value
        }
        Haptics.click()
    }

    func runRackFocus(duration: Double) {
        guard let a = rackA, let b = rackB else {
            showToast("Set focus points A and B first", symbol: "scope")
            return
        }
        rackTimer?.cancel()
        manualFocusEnabled = true
        let start = CACurrentMediaTime()
        let timer = DispatchSource.makeTimerSource(queue: sessionQueue)
        timer.schedule(deadline: .now(), repeating: 1.0 / 30.0)
        timer.setEventHandler { [weak self] in
            guard let self, let device = self.currentDevice else { return }
            let t = min((CACurrentMediaTime() - start) / max(duration, 0.1), 1)
            let tail: Double = 2.0 - 2.0 * t
            let eased: Double = t < 0.5 ? 2.0 * t * t : 1.0 - tail * tail / 2.0
            let value = a + (b - a) * Float(eased)
            if device.isLockingFocusWithCustomLensPositionSupported {
                do {
                    try device.lockForConfiguration()
                    device.setFocusModeLocked(lensPosition: value, completionHandler: nil)
                    device.unlockForConfiguration()
                } catch {}
            }
            DispatchQueue.main.async {
                self.manualFocusValue = value
            }
            if t >= 1 {
                self.rackTimer?.cancel()
                self.rackTimer = nil
                let swapA = self.rackA
                DispatchQueue.main.async {
                    self.rackA = self.rackB
                    self.rackB = swapA
                }
            }
        }
        rackTimer = timer
        timer.resume()
        Haptics.tap()
    }

    func setProgram(_ newProgram: ExposureProgram) {
        program = newProgram
        if newProgram != .auto {
            aeLocked = false
            aeLockSnapshot = false
        }
        if newProgram == .manual || newProgram == .shutterPriority {
            manualShutter = exposureSeconds
        }
        if newProgram == .manual || newProgram == .isoPriority {
            manualISO = iso
        }
        applyControlState()
        Haptics.click()
    }

    func setManualISO(_ value: Float) {
        manualISO = value
        applyControlState()
    }

    func setManualShutter(_ value: Double) {
        manualShutter = value
        applyControlState()
    }

    func setBias(_ value: Float) {
        exposureBias = value
        applyControlState()
    }

    func applyControlState() {
        let program = self.program
        let bias = exposureBias
        let isoValue = manualISO
        let shutter = manualShutter
        let s = settings.value
        let autoMotion = s.autoMotion && s.mode.isVideo && program == .auto
        let isoLimit = s.autoISOLimit
        let locked = aeLocked
        let wb = whiteBalance
        let kelvin = customKelvin
        let tintValue = customTint
        let manualFocus = manualFocusEnabled
        let focusValue = manualFocusValue
        aeLockSnapshot = locked
        sessionQueue.async {
            guard let device = self.currentDevice else { return }
            let fps = self.loopFPS
            self.loopBias = bias
            self.loopISOLimit = isoLimit
            self.loopAutoMotion = autoMotion
            if autoMotion {
                self.loopProgram = .shutterPriority
                self.loopShutter = 1.0 / (2.0 * max(fps, 1))
            } else {
                self.loopProgram = program
                self.loopShutter = shutter
            }
            self.loopISO = isoValue
            do {
                try device.lockForConfiguration()
                let format = device.activeFormat
                switch self.loopProgram {
                case .auto:
                    let mode: AVCaptureDevice.ExposureMode = locked ? .locked : .continuousAutoExposure
                    if device.isExposureModeSupported(mode) {
                        device.exposureMode = mode
                    }
                    let clampedBias = min(max(bias, device.minExposureTargetBias), device.maxExposureTargetBias)
                    device.setExposureTargetBias(clampedBias, completionHandler: nil)
                case .manual:
                    let duration = self.clampedDuration(shutter, device: device)
                    let isoClamped = min(max(isoValue, format.minISO), format.maxISO)
                    if device.isExposureModeSupported(.custom) {
                        device.setExposureModeCustom(duration: duration, iso: isoClamped, completionHandler: nil)
                    }
                case .shutterPriority:
                    let duration = self.clampedDuration(self.loopShutter, device: device)
                    let isoClamped = min(max(device.iso, format.minISO), format.maxISO)
                    if device.isExposureModeSupported(.custom) {
                        device.setExposureModeCustom(duration: duration, iso: isoClamped, completionHandler: nil)
                    }
                case .isoPriority:
                    let isoClamped = min(max(isoValue, format.minISO), format.maxISO)
                    if device.isExposureModeSupported(.custom) {
                        device.setExposureModeCustom(duration: AVCaptureDevice.currentExposureDuration, iso: isoClamped, completionHandler: nil)
                    }
                }
                self.applyWhiteBalance(device: device, preset: wb, kelvin: kelvin, tint: tintValue)
                let cinematic: Bool
                if #available(iOS 26.0, *) {
                    cinematic = self.cinematicEnabled
                } else {
                    cinematic = false
                }
                if manualFocus && !cinematic && device.isLockingFocusWithCustomLensPositionSupported {
                    device.setFocusModeLocked(lensPosition: min(max(focusValue, 0), 1), completionHandler: nil)
                }
                device.unlockForConfiguration()
            } catch {}
            if self.loopProgram == .shutterPriority || self.loopProgram == .isoPriority {
                self.startExposureLoop()
            } else {
                self.stopExposureLoop()
                DispatchQueue.main.async {
                    self.ndSuggestion = nil
                }
            }
        }
    }

    func clampedDuration(_ seconds: Double, device: AVCaptureDevice) -> CMTime {
        let format = device.activeFormat
        var maxSeconds = CMTimeGetSeconds(format.maxExposureDuration)
        if modeOnQueue.isVideo {
            let frame = CMTimeGetSeconds(device.activeVideoMaxFrameDuration)
            if frame.isFinite && frame > 0 {
                maxSeconds = min(maxSeconds, frame)
            }
        }
        let minSeconds = CMTimeGetSeconds(format.minExposureDuration)
        let value = min(max(seconds, minSeconds), maxSeconds)
        let time = CMTime(seconds: value, preferredTimescale: 1_000_000_000)
        if CMTimeCompare(time, format.minExposureDuration) < 0 {
            return format.minExposureDuration
        }
        if CMTimeCompare(time, format.maxExposureDuration) > 0 {
            return format.maxExposureDuration
        }
        return time
    }

    func startExposureLoop() {
        guard exposureTimer == nil else { return }
        let timer = DispatchSource.makeTimerSource(queue: sessionQueue)
        timer.schedule(deadline: .now() + 0.1, repeating: 0.1)
        timer.setEventHandler { [weak self] in
            self?.exposureLoopTick()
        }
        exposureTimer = timer
        timer.resume()
    }

    func stopExposureLoop() {
        exposureTimer?.cancel()
        exposureTimer = nil
    }

    func exposureLoopTick() {
        guard let device = currentDevice, device.exposureMode == .custom else { return }
        let offset = device.exposureTargetOffset - loopBias
        guard offset.isFinite else { return }
        let format = device.activeFormat
        var suggestion: String?
        if abs(offset) > 0.12 {
            do {
                try device.lockForConfiguration()
                switch loopProgram {
                case .shutterPriority:
                    let maxISO = loopISOLimit > 0 ? min(loopISOLimit, format.maxISO) : format.maxISO
                    let target = device.iso * powf(2, -offset * 0.7)
                    let clampedISO = min(max(target, format.minISO), maxISO)
                    device.setExposureModeCustom(duration: clampedDuration(loopShutter, device: device), iso: clampedISO, completionHandler: nil)
                    if clampedISO <= format.minISO + 0.5 && offset > 0.4 {
                        let stops = Int(ceil(Double(offset)))
                        suggestion = "Add ND\(Int(pow(2.0, Double(stops)))) (\(stops) stop\(stops == 1 ? "" : "s"))"
                    } else if clampedISO >= maxISO - 0.5 && offset < -0.6 {
                        suggestion = "Underexposed at max ISO"
                    }
                case .isoPriority:
                    let current = CMTimeGetSeconds(device.exposureDuration)
                    let target = current * pow(2.0, Double(-offset) * 0.7)
                    device.setExposureModeCustom(duration: clampedDuration(target, device: device), iso: AVCaptureDevice.currentISO, completionHandler: nil)
                default:
                    break
                }
                device.unlockForConfiguration()
            } catch {}
        }
        let finalSuggestion = suggestion
        DispatchQueue.main.async {
            if self.ndSuggestion != finalSuggestion {
                self.ndSuggestion = finalSuggestion
            }
        }
    }

    func setWhiteBalance(_ preset: WhiteBalancePreset) {
        whiteBalance = preset
        if preset != .custom && preset != .auto {
            customKelvin = preset.kelvin
            customTint = 0
        }
        applyControlState()
        Haptics.click()
    }

    func setKelvin(_ kelvin: Float, tint: Float) {
        whiteBalance = .custom
        customKelvin = kelvin
        customTint = tint
        applyControlState()
    }

    func grayCardWhiteBalance() {
        withLockedDevice { device in
            guard device.isLockingWhiteBalanceWithCustomDeviceGainsSupported else { return }
            let gains = self.normalizedGains(device.grayWorldDeviceWhiteBalanceGains, device: device)
            device.setWhiteBalanceModeLocked(with: gains, completionHandler: nil)
            let values = device.temperatureAndTintValues(for: gains)
            DispatchQueue.main.async {
                self.whiteBalance = .custom
                self.customKelvin = values.temperature
                self.customTint = values.tint
            }
        }
        Haptics.success()
        showToast("White balance set from scene", symbol: "eyedropper")
    }

    func normalizedGains(_ input: AVCaptureDevice.WhiteBalanceGains, device: AVCaptureDevice) -> AVCaptureDevice.WhiteBalanceGains {
        var gains = input
        let minimum = min(gains.redGain, min(gains.greenGain, gains.blueGain))
        if minimum < 1 && minimum > 0 {
            let scale = 1 / minimum
            gains.redGain *= scale
            gains.greenGain *= scale
            gains.blueGain *= scale
        }
        let maxGain = device.maxWhiteBalanceGain
        gains.redGain = min(max(gains.redGain, 1), maxGain)
        gains.greenGain = min(max(gains.greenGain, 1), maxGain)
        gains.blueGain = min(max(gains.blueGain, 1), maxGain)
        return gains
    }

    func applyWhiteBalance(device: AVCaptureDevice, preset: WhiteBalancePreset, kelvin: Float, tint: Float) {
        if preset == .auto {
            if device.isWhiteBalanceModeSupported(.continuousAutoWhiteBalance) {
                device.whiteBalanceMode = .continuousAutoWhiteBalance
            }
            return
        }
        guard device.isLockingWhiteBalanceWithCustomDeviceGainsSupported else {
            if device.isWhiteBalanceModeSupported(.locked) {
                device.whiteBalanceMode = .locked
            }
            return
        }
        let k = preset == .custom ? kelvin : preset.kelvin
        let t = preset == .custom ? tint : 0
        let values = AVCaptureDevice.WhiteBalanceTemperatureAndTintValues(temperature: k, tint: t)
        let gains = normalizedGains(device.deviceWhiteBalanceGains(for: values), device: device)
        device.setWhiteBalanceModeLocked(with: gains, completionHandler: nil)
    }

    func applyTorch() {
        let mode = settings.value.flash
        let recording = isRecording
        let video = settings.value.mode.isVideo
        withLockedDevice { device in
            guard device.hasTorch, device.isTorchAvailable else { return }
            let on = mode == .torch || (video && mode == .on && recording)
            if on {
                try? device.setTorchModeOn(level: AVCaptureDevice.maxAvailableTorchLevel)
            } else if device.torchMode != .off, device.isTorchModeSupported(.off) {
                device.torchMode = .off
            }
        }
    }

    func cycleFlash() {
        let order: [FlashSetting] = settings.value.mode.isVideo ? [.off, .torch] : [.off, .auto, .on, .torch]
        let current = settings.value.flash
        let index = order.firstIndex(of: current) ?? 0
        let next = order[(index + 1) % order.count]
        settings.update { $0.flash = next }
        Haptics.click()
    }

    func showVideoEffects() {
        AVCaptureDevice.showSystemUserInterface(.videoEffects)
    }

    func toggleCenterStage() {
        let mode = AVCaptureDevice.centerStageControlMode
        if mode != .app {
            AVCaptureDevice.centerStageControlMode = .cooperative
        }
        AVCaptureDevice.isCenterStageEnabled.toggle()
        showToast(AVCaptureDevice.isCenterStageEnabled ? "Center Stage on" : "Center Stage off", symbol: "person.crop.rectangle")
    }
}
