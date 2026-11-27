import AVFoundation
import SwiftUI
import UIKit

struct CameraScreen: View {
    @EnvironmentObject var engine: CameraEngine
    @EnvironmentObject var settings: SettingsStore
    @EnvironmentObject var compose: ComposeController
    @EnvironmentObject var motion: MotionMonitor

    @State var showPro = false
    @State var showFormat = false
    @State var showLooks = false
    @State var showSettings = false
    @State var focusPoint: CGPoint? = nil
    @State var focusLocked = false
    @State var reticleID = UUID()
    @State var pinchStart: CGFloat? = nil
    @State var biasStart: Float? = nil
    @State var hideReticleWork: DispatchWorkItem? = nil
    @State var lastLongPress = Date.distantPast
    @State var shutterPressed = false
    @State var showZoomDial = false

    var s: CameraSettings { settings.value }

    var currentLook: FilmLook {
        LookLibrary.look(id: s.lookID, imported: settings.importedLooks)
    }

    var imageAspect: CGFloat {
        let size = engine.bufferSize
        let w = max(size.width, 1)
        let h = max(size.height, 1)
        return min(w, h) / max(w, h)
    }

    var needsMetal: Bool {
        if !currentLook.isNone { return true }
        if s.mode.isVideo && s.colorProfile.isLog { return true }
        if s.anamorphic.factor != 1 { return true }
        if s.exposureAssist != .off { return true }
        if s.focusAssist != .off { return true }
        let texture: [Double] = [s.grain, s.halation, s.bloom, s.vignette]
        return texture.contains { $0 > 0.001 }
    }

    var showsAspectMask: Bool {
        if s.aspect.isNative { return false }
        if s.mode.isVideo && s.aspect == .r16x9 { return false }
        return true
    }

    var body: some View {
        GeometryReader { geo in
            let width = geo.size.width - 12
            let chrome: CGFloat = 46 + 50 + 34 + 100
            let available = max(geo.size.height - chrome, 200)
            let ideal = width / imageAspect
            let height = min(ideal, available)
            VStack(spacing: 0) {
                topBar
                    .frame(height: 46)
                viewfinder(size: CGSize(width: width, height: height))
                    .frame(width: width, height: height)
                Spacer(minLength: 0)
                controlRow
                    .frame(height: 50)
                ModePicker(selection: s.mode, disabled: engine.isRecording || engine.isCapturing) { mode in
                    settings.update { $0.mode = mode }
                    Haptics.click()
                }
                .frame(height: 34)
                shutterRow
                    .frame(height: 100)
            }
            .frame(width: geo.size.width, height: geo.size.height)
        }
        .background(Color.black)
        .background(
            HardwareShutterView(enabled: s.hardwareShutter, onBegan: {
                if s.drive == .burst && !s.mode.isVideo {
                    engine.shutterPressBegan()
                }
            }, onEnded: {
                if engine.burstTimer != nil {
                    engine.shutterPressEnded()
                } else {
                    engine.shutterTapped()
                }
            })
            .frame(width: 1, height: 1)
        )
        .sheet(isPresented: $showFormat) {
            FormatSheet()
                .environmentObject(engine)
                .environmentObject(settings)
                .presentationDetents([.medium, .large])
        }
        .sheet(isPresented: $showLooks) {
            LookPickerSheet()
                .environmentObject(engine)
                .environmentObject(settings)
                .presentationDetents([.medium, .large])
        }
        .sheet(isPresented: $showSettings) {
            QuickSettingsSheet()
                .environmentObject(engine)
                .environmentObject(settings)
                .presentationDetents([.medium, .large])
        }
        .onChange(of: engine.toast) { _, newValue in
            guard let newValue else { return }
            DispatchQueue.main.asyncAfter(deadline: .now() + 2.4) {
                if engine.toast?.id == newValue.id {
                    withAnimation {
                        engine.toast = nil
                    }
                }
            }
        }
    }

    var topBar: some View {
        HStack(spacing: 10) {
            if engine.capabilities.supportsFlash || engine.capabilities.supportsTorch {
                CircleIconButton(symbol: s.flash.symbol, size: 36, active: s.flash != .off, angle: motion.interfaceAngle) {
                    engine.cycleFlash()
                }
            }
            if !s.mode.isVideo && engine.capabilities.supportsLivePhoto && s.mode == .photo {
                CircleIconButton(symbol: s.livePhoto ? "livephoto" : "livephoto.slash", size: 36, active: s.livePhoto, angle: motion.interfaceAngle) {
                    settings.update { $0.livePhoto.toggle() }
                }
            }
            CircleIconButton(symbol: s.timer == .off ? "timer" : "timer.circle.fill", size: 36, active: s.timer != .off, angle: motion.interfaceAngle) {
                let all = TimerSetting.allCases
                let index = all.firstIndex(of: s.timer) ?? 0
                settings.update { $0.timer = all[(index + 1) % all.count] }
                Haptics.click()
            }
            Spacer(minLength: 4)
            if engine.isRecording {
                RecordingBadge(time: engine.recordingTime, paused: engine.isPaused, frames: "\(Fmt.fps(engine.activeFPS))p")
            } else {
                Button {
                    showFormat = true
                } label: {
                    HStack(spacing: 4) {
                        Text(engine.activeFormatLabel.isEmpty ? "FORMAT" : engine.activeFormatLabel)
                            .font(.system(size: 11, weight: .bold, design: .monospaced))
                            .lineLimit(1)
                            .minimumScaleFactor(0.7)
                        Image(systemName: "chevron.down")
                            .font(.system(size: 9, weight: .bold))
                    }
                    .foregroundStyle(.white)
                    .glassCapsule(padding: 10)
                }
                .buttonStyle(.plain)
            }
            Spacer(minLength: 4)
            if engine.processingCount > 0 {
                ProgressView()
                    .tint(.white)
                    .scaleEffect(0.8)
            }
            CircleIconButton(symbol: "gearshape.fill", size: 36, angle: motion.interfaceAngle) {
                showSettings = true
            }
        }
        .padding(.horizontal, 12)
    }

    func viewfinder(size: CGSize) -> some View {
        ZStack {
            CameraPreviewView(previewLayer: engine.previewLayer)
            if needsMetal {
                MetalPreview(frameStore: engine.frameStore)
            }
            if compose.isActive {
                GridOverlay(style: .thirds)
            } else if s.grid != .off {
                GridOverlay(style: s.grid)
            }
            if showsAspectMask {
                AspectMaskOverlay(aspect: s.aspect, landscape: motion.isLandscape)
            }
            if s.showLevel && !compose.isActive {
                LevelOverlay(motion: motion)
            }
            if let focusPoint {
                FocusReticle(point: focusPoint, locked: focusLocked, bias: engine.exposureBias)
                    .id(reticleID)
            }
            ComposeOverlay(compose: compose, size: size, imageAspect: imageAspect, currentZoom: engine.displayZoom)
            VStack {
                HStack(alignment: .top) {
                    if s.scope != .off {
                        ScopeOverlay(kind: s.scope, data: engine.scope)
                            .frame(width: 128, height: 74)
                    }
                    Spacer()
                    statusTags
                }
                .padding(10)
                Spacer()
            }
            if s.audioMeters && s.mode.needsAudio && !engine.audioLevels.isEmpty {
                HStack {
                    AudioMeterOverlay(levels: engine.audioLevels)
                        .padding(.leading, 8)
                    Spacer()
                }
            }
            if engine.countdown > 0 {
                CountdownOverlay(value: engine.countdown)
            }
            if engine.isCapturing && s.mode.usesStacking {
                VStack(spacing: 8) {
                    ProgressView(value: engine.captureProgress)
                        .tint(Palette.accent)
                        .frame(width: 160)
                    Text("Hold steady")
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(.white)
                }
                .padding(14)
                .glassCard()
            }
            Color.black
                .opacity(engine.shutterFlash ? 0.75 : 0)
                .allowsHitTesting(false)
            if let toast = engine.toast {
                VStack {
                    ToastView(toast: toast)
                        .padding(.top, compose.isActive ? 70 : 12)
                    Spacer()
                }
            }
        }
        .frame(width: size.width, height: size.height)
        .clipShape(RoundedRectangle(cornerRadius: 22, style: .continuous))
        .contentShape(Rectangle())
        .gesture(
            SpatialTapGesture(count: 2)
                .onEnded { _ in
                    engine.unlockAEAF()
                    focusLocked = false
                    withAnimation {
                        focusPoint = nil
                    }
                }
                .exclusively(before: SpatialTapGesture(count: 1).onEnded { value in
                    handleTap(at: value.location)
                })
        )
        .simultaneousGesture(
            LongPressGesture(minimumDuration: 0.6)
                .onEnded { _ in
                    let point = focusPoint ?? CGPoint(x: size.width / 2, y: size.height / 2)
                    lastLongPress = Date()
                    focusPoint = point
                    focusLocked = true
                    reticleID = UUID()
                    hideReticleWork?.cancel()
                    let devicePoint = engine.previewLayer.captureDevicePointConverted(fromLayerPoint: point)
                    engine.lockAEAF(at: devicePoint)
                    Haptics.success()
                }
        )
        .simultaneousGesture(
            MagnifyGesture()
                .onChanged { value in
                    if pinchStart == nil {
                        pinchStart = engine.displayZoom
                    }
                    engine.setZoom(display: (pinchStart ?? 1) * value.magnification, animated: false)
                }
                .onEnded { _ in
                    pinchStart = nil
                }
        )
        .simultaneousGesture(
            DragGesture(minimumDistance: 14)
                .onChanged { value in
                    let vertical = abs(value.translation.height) > abs(value.translation.width)
                    if vertical && focusPoint != nil && engine.program == .auto && pinchStart == nil {
                        if biasStart == nil {
                            biasStart = engine.exposureBias
                        }
                        let raw = (biasStart ?? 0) - Float(value.translation.height / 110)
                        let range = engine.capabilities.biasRange
                        let clamped = min(max(raw, max(range.lowerBound, -4)), min(range.upperBound, 4))
                        engine.setBias((clamped * 10).rounded() / 10)
                        scheduleReticleHide()
                    }
                }
                .onEnded { value in
                    defer { biasStart = nil }
                    guard biasStart == nil, pinchStart == nil else { return }
                    let dx = value.translation.width
                    if abs(dx) > 70 && abs(dx) > abs(value.translation.height) * 1.6 && !engine.isRecording && !engine.isCapturing {
                        stepMode(dx < 0 ? 1 : -1)
                    }
                }
        )
        .overlay(alignment: .bottom) {
            VStack(spacing: 8) {
                if compose.stage == .ready {
                    ComposeModeToggle(compose: compose)
                }
                if showPro {
                    ProControlsPanel()
                        .padding(.horizontal, 8)
                        .transition(.move(edge: .bottom).combined(with: .opacity))
                }
                if showZoomDial, let lens = engine.currentLens {
                    zoomDial(lens: lens)
                        .padding(.horizontal, 10)
                }
                HStack {
                    if s.mode.isVideo || s.mode == .photo || s.mode == .portrait {
                        Text(Fmt.zoom(engine.displayZoom))
                            .font(.system(size: 11, weight: .bold, design: .monospaced))
                            .foregroundStyle(.white)
                            .frame(width: 36, height: 36)
                            .background(Circle().fill(Color.black.opacity(0.45)))
                            .opacity(compose.isActive ? 1 : 0)
                    }
                    Spacer()
                    if let lens = engine.currentLens {
                        ZoomBar(presets: lens.zoomPresets, current: engine.displayZoom, angle: motion.interfaceAngle) { value in
                            engine.setZoom(display: value, animated: true, rate: 12)
                            Haptics.click()
                        } onLongPress: {
                            withAnimation {
                                showZoomDial.toggle()
                            }
                        }
                    }
                    Spacer()
                    CircleIconButton(symbol: s.flash.symbol, size: 36, active: s.flash != .off, angle: motion.interfaceAngle) {
                        engine.cycleFlash()
                    }
                    .opacity(compose.isActive ? 1 : 0)
                    .disabled(!compose.isActive)
                }
                .padding(.horizontal, 10)
            }
            .padding(.bottom, 10)
            .animation(.spring(response: 0.3, dampingFraction: 0.85), value: showPro)
        }
    }

    func zoomDial(lens: LensOption) -> some View {
        let low = Double(lens.minDisplayZoom)
        let high = Double(lens.maxDisplayZoom)
        let steps = 120
        let values: [Double] = (0...steps).map { i in
            low * pow(high / max(low, 0.01), Double(i) / Double(steps))
        }
        var nearest = 0
        var best = Double.greatestFiniteMagnitude
        for (i, v) in values.enumerated() where abs(v - Double(engine.displayZoom)) < best {
            best = abs(v - Double(engine.displayZoom))
            nearest = i
        }
        return RulerDial(count: values.count, index: nearest, majorEvery: 10, label: { Fmt.zoom(CGFloat(values[$0])) }) { index in
            engine.setZoom(display: CGFloat(values[index]), animated: false)
        }
        .padding(.horizontal, 8)
        .glassCard(radius: 16)
    }

    var statusTags: some View {
        VStack(alignment: .trailing, spacing: 4) {
            if let nd = engine.ndSuggestion {
                tag(nd, color: Palette.accent)
            }
            if let thermal = engine.thermalWarning {
                tag(thermal, color: .orange)
            }
            if engine.cinematicActive {
                tag(String(format: "CINEMATIC f/%.1f", engine.simulatedAperture), color: .white)
            }
            if !currentLook.isNone {
                tag(currentLook.name, color: .white)
            }
            if s.photoFormat.wantsRAW && !s.mode.isVideo {
                tag(s.photoFormat.title, color: .white)
            }
            if engine.aeLocked {
                tag("AE-L", color: Palette.accent)
            }
            if engine.manualFocusEnabled {
                tag("MF", color: Palette.accent)
            }
            if engine.burstCount > 0 {
                tag("BURST \(engine.burstCount)", color: Palette.accent)
            }
            if engine.intervalRunning {
                tag("INTERVAL \(Int(engine.captureProgress * 100))%", color: Palette.accent)
            }
        }
        .allowsHitTesting(false)
    }

    func tag(_ text: String, color: Color) -> some View {
        Text(text)
            .font(.system(size: 10, weight: .bold, design: .monospaced))
            .foregroundStyle(color)
            .padding(.horizontal, 7)
            .padding(.vertical, 3)
            .background(Capsule().fill(Color.black.opacity(0.5)))
    }

    func handleTap(at location: CGPoint) {
        if Date().timeIntervalSince(lastLongPress) < 0.8 {
            return
        }
        let devicePoint = engine.previewLayer.captureDevicePointConverted(fromLayerPoint: location)
        if focusLocked {
            engine.unlockAEAF()
        }
        focusLocked = false
        focusPoint = location
        reticleID = UUID()
        engine.focus(at: devicePoint, alsoExpose: true, lock: false)
        scheduleReticleHide()
    }

    func scheduleReticleHide() {
        hideReticleWork?.cancel()
        let work = DispatchWorkItem {
            if !focusLocked {
                withAnimation(.easeOut(duration: 0.3)) {
                    focusPoint = nil
                }
            }
        }
        hideReticleWork = work
        DispatchQueue.main.asyncAfter(deadline: .now() + 2.6, execute: work)
    }

    func stepMode(_ delta: Int) {
        let modes = CaptureMode.allCases
        guard let index = modes.firstIndex(of: s.mode) else { return }
        let next = min(max(index + delta, 0), modes.count - 1)
        if next != index {
            settings.update { $0.mode = modes[next] }
            Haptics.click()
        }
    }

    var controlRow: some View {
        HStack {
            Button {
                settings.update { $0.grid = $0.grid == .off ? .thirds : .off }
                Haptics.click()
            } label: {
                Image(systemName: s.grid == .off ? "grid" : "checkmark.rectangle.stack")
                    .symbolRenderingMode(.hierarchical)
                    .font(.system(size: 19, weight: .semibold))
                    .foregroundStyle(s.grid == .off ? Color.white.opacity(0.7) : Color.white)
                    .frame(width: 44, height: 44)
                    .rotatesWithDevice(motion.interfaceAngle)
            }
            .buttonStyle(.plain)
            Spacer()
            lensMenu
            Spacer()
            centerControl
            Spacer()
            Button {
                withAnimation {
                    showPro.toggle()
                }
                Haptics.click()
            } label: {
                Image(systemName: "slider.horizontal.3")
                    .font(.system(size: 18, weight: .semibold))
                    .foregroundStyle(showPro ? Color.black : Color.white)
                    .frame(width: 40, height: 40)
                    .background(Circle().fill(showPro ? Palette.accent : Color.white.opacity(0.08)))
                    .rotatesWithDevice(motion.interfaceAngle)
            }
            .buttonStyle(.plain)
            Spacer()
            Menu {
                ForEach(AspectRatioChoice.all) { aspect in
                    Button {
                        settings.update { $0.aspect = aspect }
                    } label: {
                        if aspect == s.aspect {
                            Label(aspect.label, systemImage: "checkmark")
                        } else {
                            Text(aspect.label)
                        }
                    }
                }
            } label: {
                Text(s.aspect.label)
                    .font(.system(size: 11, weight: .bold, design: .monospaced))
                    .foregroundStyle(.white)
                    .frame(width: 44, height: 30)
                    .overlay(RoundedRectangle(cornerRadius: 6).stroke(Color.white.opacity(0.7), lineWidth: 1.2))
                    .rotatesWithDevice(motion.interfaceAngle)
            }
        }
        .padding(.horizontal, 18)
    }

    @ViewBuilder
    var centerControl: some View {
        if compose.stage == .framing {
            Button {
                compose.zoomInMore()
            } label: {
                HStack(spacing: 6) {
                    Image(systemName: "sparkles")
                    Text("Zoom In More")
                }
                .font(.system(size: 14, weight: .semibold))
                .foregroundStyle(.white)
                .padding(.horizontal, 14)
                .padding(.vertical, 9)
                .background(Capsule().fill(Color.white.opacity(0.12)))
                .overlay(Capsule().stroke(Palette.aiLinear, lineWidth: 1))
            }
            .buttonStyle(.plain)
        } else {
            Button {
                if s.mode.isVideo && !compose.isActive {
                    settings.update { $0.mode = .photo }
                }
                compose.toggle()
                updateScopes()
                Haptics.tap()
            } label: {
                Image(systemName: compose.isActive ? "sparkles.rectangle.stack.fill" : "camera.metering.matrix")
                    .font(.system(size: 19, weight: .semibold))
                    .foregroundStyle(compose.isActive ? AnyShapeStyle(Palette.aiLinear) : AnyShapeStyle(Color.white))
                    .frame(width: 44, height: 44)
                    .rotatesWithDevice(motion.interfaceAngle)
            }
            .buttonStyle(.plain)
        }
    }

    func updateScopes() {
        DispatchQueue.main.async {
            engine.updatePreviewState()
        }
    }

    var lensMenu: some View {
        Menu {
            ForEach(engine.lenses) { lens in
                Button {
                    engine.selectLens(lens)
                } label: {
                    Label("\(lens.name) · \(Fmt.zoom(lens.isVirtual ? 1 : lens.displayMultiplier))", systemImage: lens.id == engine.currentLens?.id ? "checkmark.circle.fill" : lens.symbol)
                }
            }
            Divider()
            Button {
                engine.showVideoEffects()
            } label: {
                Label("System video effects", systemImage: "sparkles.rectangle.stack")
            }
        } label: {
            Image(systemName: "camera.aperture")
                .font(.system(size: 19, weight: .semibold))
                .foregroundStyle(.white)
                .frame(width: 44, height: 44)
                .rotatesWithDevice(motion.interfaceAngle)
        }
        .disabled(engine.isRecording)
    }

    var shutterRow: some View {
        HStack {
            leftShutterControl
                .frame(width: 96)
            Spacer()
            ShutterButton(
                mode: s.mode,
                isRecording: engine.isRecording,
                isCapturing: engine.isCapturing,
                progress: engine.captureProgress,
                aiActive: compose.isActive,
                pressed: shutterPressed
            )
            .gesture(
                DragGesture(minimumDistance: 0)
                    .onChanged { _ in
                        if !shutterPressed {
                            shutterPressed = true
                            if s.drive == .burst && !s.mode.isVideo && s.timer == .off {
                                engine.shutterPressBegan()
                            }
                        }
                    }
                    .onEnded { _ in
                        shutterPressed = false
                        if engine.burstTimer != nil {
                            engine.shutterPressEnded()
                        } else if !(s.drive == .burst && !s.mode.isVideo && s.timer == .off) {
                            engine.shutterTapped()
                        }
                    }
            )
            Spacer()
            rightShutterControl
                .frame(width: 96)
        }
        .padding(.horizontal, 18)
    }

    @ViewBuilder
    var leftShutterControl: some View {
        if engine.isRecording {
            CircleIconButton(symbol: engine.isPaused ? "record.circle" : "pause.fill", size: 50, angle: motion.interfaceAngle) {
                engine.togglePause()
            }
        } else {
            Button {
                showLooks = true
            } label: {
                FilmCanister(look: currentLook, size: 50, selected: !currentLook.isNone)
                    .rotatesWithDevice(motion.interfaceAngle)
                    .shadow(color: currentLook.canisterColor.opacity(0.5), radius: currentLook.isNone ? 0 : 8)
            }
            .buttonStyle(.plain)
        }
    }

    @ViewBuilder
    var rightShutterControl: some View {
        if compose.isActive {
            Button {
                compose.stop()
                updateScopes()
                Haptics.tap()
            } label: {
                VStack(spacing: 4) {
                    Image(systemName: "xmark")
                        .font(.system(size: 17, weight: .semibold))
                    Text("Exit AI Compose")
                        .font(.system(size: 11, weight: .semibold))
                        .lineLimit(1)
                        .minimumScaleFactor(0.7)
                }
                .foregroundStyle(.white)
            }
            .buttonStyle(.plain)
        } else if engine.isRecording {
            CircleIconButton(symbol: "camera.fill", size: 50, angle: motion.interfaceAngle) {
                engine.grabStill()
            }
        } else if engine.isCapturing && s.mode.usesStacking {
            CircleIconButton(symbol: "xmark", size: 50, angle: motion.interfaceAngle) {
                engine.cancelStack()
            }
        } else {
            CircleIconButton(symbol: "arrow.triangle.2.circlepath", size: 50, angle: motion.interfaceAngle) {
                engine.flipCamera()
            }
            .disabled(engine.isRecording)
        }
    }
}

struct ZoomBar: View {
    let presets: [CGFloat]
    let current: CGFloat
    let angle: Double
    let onSelect: (CGFloat) -> Void
    let onLongPress: () -> Void

    var activePreset: CGFloat? {
        presets.filter { $0 <= current * 1.02 }.max() ?? presets.first
    }

    var body: some View {
        HStack(spacing: 2) {
            ForEach(presets, id: \.self) { preset in
                let isActive = preset == activePreset
                Button {
                    onSelect(preset)
                } label: {
                    Text(isActive ? Fmt.zoom(current) : Fmt.zoom(preset))
                        .font(.system(size: isActive ? 12 : 11, weight: .bold))
                        .foregroundStyle(isActive ? Palette.accent : Color.white)
                        .frame(width: 34, height: 34)
                        .background(Circle().fill(isActive ? Color.black.opacity(0.55) : Color.clear))
                        .rotatesWithDevice(angle)
                }
                .buttonStyle(.plain)
            }
        }
        .padding(3)
        .background(Capsule().fill(Color.black.opacity(0.35)))
        .onLongPressGesture(minimumDuration: 0.4) {
            onLongPress()
            Haptics.tap()
        }
    }
}

struct ModePicker: View {
    let selection: CaptureMode
    let disabled: Bool
    let onSelect: (CaptureMode) -> Void

    var body: some View {
        ScrollViewReader { proxy in
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 20) {
                    ForEach(CaptureMode.allCases) { mode in
                        Button {
                            guard !disabled else { return }
                            onSelect(mode)
                        } label: {
                            Text(mode.title)
                                .font(.system(size: 13, weight: .bold))
                                .foregroundStyle(mode == selection ? Palette.accent : Color.white.opacity(disabled ? 0.3 : 0.75))
                        }
                        .buttonStyle(.plain)
                        .id(mode)
                    }
                }
                .padding(.horizontal, 160)
            }
            .onAppear {
                proxy.scrollTo(selection, anchor: .center)
            }
            .onChange(of: selection) { _, newValue in
                withAnimation(.easeInOut(duration: 0.25)) {
                    proxy.scrollTo(newValue, anchor: .center)
                }
            }
        }
    }
}

struct ShutterButton: View {
    let mode: CaptureMode
    let isRecording: Bool
    let isCapturing: Bool
    let progress: Double
    let aiActive: Bool
    let pressed: Bool

    var body: some View {
        ZStack {
            if aiActive {
                Circle()
                    .stroke(Palette.ai, lineWidth: 4)
                    .frame(width: 80, height: 80)
            } else {
                Circle()
                    .stroke(Color.white, lineWidth: 4)
                    .frame(width: 80, height: 80)
            }
            if progress > 0.001 {
                Circle()
                    .trim(from: 0, to: CGFloat(progress))
                    .stroke(Palette.accent, style: StrokeStyle(lineWidth: 4, lineCap: .round))
                    .rotationEffect(.degrees(-90))
                    .frame(width: 80, height: 80)
            }
            inner
                .scaleEffect(pressed ? 0.88 : 1)
                .animation(.spring(response: 0.25, dampingFraction: 0.6), value: pressed)
        }
        .frame(width: 84, height: 84)
        .contentShape(Circle())
    }

    @ViewBuilder
    var inner: some View {
        if mode.isVideo {
            RoundedRectangle(cornerRadius: isRecording ? 8 : 34, style: .continuous)
                .fill(Palette.record)
                .frame(width: isRecording ? 32 : 66, height: isRecording ? 32 : 66)
                .animation(.spring(response: 0.3, dampingFraction: 0.75), value: isRecording)
        } else if mode.usesStacking {
            ZStack {
                Circle().fill(Color.white).frame(width: 66, height: 66)
                Image(systemName: mode == .night ? "moon.stars.fill" : "timelapse")
                    .font(.system(size: 22, weight: .semibold))
                    .foregroundStyle(.black)
                    .opacity(isCapturing ? 0.3 : 1)
            }
        } else {
            Circle()
                .fill(Color.white)
                .frame(width: 66, height: 66)
                .opacity(isCapturing ? 0.7 : 1)
        }
    }
}
