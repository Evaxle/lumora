import AVFoundation
import SwiftUI
import UniformTypeIdentifiers

struct FormatSheet: View {
    @EnvironmentObject var engine: CameraEngine
    @EnvironmentObject var settings: SettingsStore
    @Environment(\.dismiss) var dismiss

    var mode: CaptureMode { settings.value.mode }

    var currentResolution: VideoResolution {
        switch mode {
        case .cinema: return settings.value.cinemaResolution
        case .slowMotion: return settings.value.slowMoResolution
        case .timelapse: return settings.value.timelapseResolution
        default: return settings.value.videoResolution
        }
    }

    var currentFPS: Double {
        switch mode {
        case .cinema: return settings.value.cinemaFPS
        case .slowMotion: return settings.value.slowMoFPS
        case .timelapse: return 30
        default: return settings.value.videoFPS
        }
    }

    func setResolution(_ res: VideoResolution) {
        let available = engine.capabilities.resolutionFPS[res] ?? []
        settings.update { s in
            switch s.mode {
            case .cinema:
                s.cinemaResolution = res
                if !available.contains(s.cinemaFPS), let first = available.first(where: { $0 >= 24 }) ?? available.first { s.cinemaFPS = first }
            case .slowMotion:
                s.slowMoResolution = res
                if !available.contains(s.slowMoFPS), let best = available.max() { s.slowMoFPS = best }
            case .timelapse:
                s.timelapseResolution = res
            default:
                s.videoResolution = res
                if !available.contains(s.videoFPS), let best = available.filter({ $0 <= 60 }).max() ?? available.first { s.videoFPS = best }
            }
        }
    }

    func setFPS(_ fps: Double) {
        settings.update { s in
            switch s.mode {
            case .cinema: s.cinemaFPS = fps
            case .slowMotion: s.slowMoFPS = fps
            default: s.videoFPS = fps
            }
        }
    }

    var videoCodecs: [VideoCodecChoice] {
        let available = engine.videoOutput.availableVideoCodecTypesForAssetWriter(writingTo: .mov)
        let list = VideoCodecChoice.allCases.filter { available.contains($0.codecType) }
        return list.isEmpty ? [.hevc, .h264] : list
    }

    var photoFormats: [PhotoFileFormat] {
        PhotoFileFormat.allCases.filter { format in
            switch format {
            case .rawDNG, .rawPlusHEIF: return engine.capabilities.supportsBayerRAW
            case .proRAW, .proRAWPlusHEIF: return engine.capabilities.supportsProRAW
            default: return true
            }
        }
    }

    var photoResolutions: [PhotoResolutionChoice] {
        let pixels = engine.capabilities.photoDimensions.map { Int($0.width) * Int($0.height) }
        return PhotoResolutionChoice.allCases.filter { choice in
            choice == .max || pixels.contains { $0 <= choice.targetPixels && $0 > choice.targetPixels / 2 }
        }
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 14) {
                    if mode.isVideo {
                        videoSection
                    } else {
                        photoSection
                    }
                }
                .padding()
            }
            .background(Color.black)
            .navigationTitle(mode.isVideo ? "Video Format" : "Photo Format")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Done") { dismiss() }
                }
            }
        }
        .preferredColorScheme(.dark)
    }

    @ViewBuilder
    var videoSection: some View {
        let resolutions = engine.capabilities.sortedResolutions
        let fpsOptions = engine.capabilities.resolutionFPS[currentResolution] ?? [30]
        SectionHeader(title: "Resolution")
        LazyVGrid(columns: [GridItem(.adaptive(minimum: 104), spacing: 8)], spacing: 8) {
            ForEach(resolutions) { res in
                Button {
                    setResolution(res)
                    Haptics.click()
                } label: {
                    VStack(spacing: 2) {
                        Text(res.label)
                            .font(.system(size: 13, weight: .bold))
                        Text(res.detail)
                            .font(.system(size: 10, design: .monospaced))
                            .opacity(0.7)
                        Text("up to \(Fmt.fps(engine.capabilities.resolutionFPS[res]?.max() ?? 30)) fps")
                            .font(.system(size: 9))
                            .opacity(0.6)
                    }
                    .foregroundStyle(res == currentResolution ? Color.black : Color.white)
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 8)
                    .background(RoundedRectangle(cornerRadius: 12).fill(res == currentResolution ? Palette.accent : Color.white.opacity(0.08)))
                }
                .buttonStyle(.plain)
            }
        }
        if mode != .timelapse {
            ChoiceRow(title: "Frame rate", options: fpsOptions, selection: currentFPS, label: { "\(Fmt.fps($0)) fps" }) { fps in
                setFPS(fps)
            }
        }
        if mode == .slowMotion {
            ChoiceRow(title: "Slow-motion playback", options: SlowMotionPlayback.allCases, selection: settings.value.slowMoPlayback, label: { $0.title }) { value in
                settings.update { $0.slowMoPlayback = value }
            }
            let factor = (settings.value.slowMoPlayback.playbackFPS).map { currentFPS / $0 }
            Text(factor.map { String(format: "Plays %.1f× slower everywhere. Audio is removed when conformed.", $0) } ?? "Saved at the native frame rate so editors can retime it.")
                .font(.system(size: 11))
                .foregroundStyle(.white.opacity(0.6))
        }
        if mode == .timelapse {
            ChoiceRow(title: "Capture interval", options: TimelapseInterval.allCases, selection: settings.value.timelapseInterval, label: { $0.title }) { value in
                settings.update { $0.timelapseInterval = value }
            }
        }
        ChoiceRow(title: "Codec", options: videoCodecs, selection: settings.value.codec, label: { $0.title }) { value in
            settings.update { $0.codec = value }
        }
        ChoiceRow(title: "Color", options: engine.capabilities.colorProfiles.isEmpty ? [.standard] : engine.capabilities.colorProfiles, selection: settings.value.colorProfile, label: { $0.title }) { value in
            settings.update { $0.colorProfile = value }
        }
        if !settings.value.codec.isProRes {
            ChoiceRow(title: "Bitrate", options: BitrateLevel.allCases, selection: settings.value.bitrate, label: { $0.title }) { value in
                settings.update { $0.bitrate = value }
            }
            let estimate = MovieRecorder.targetBitrate(width: currentResolution.width, height: currentResolution.height, fps: currentFPS, codec: settings.value.codec, multiplier: settings.value.bitrate.multiplier)
            Text("≈ \(estimate / 1_000_000) Mbps · \(String(format: "%.1f", Double(estimate) / 8 / 1_000_000_000 * 60)) GB per minute")
                .font(.system(size: 11, design: .monospaced))
                .foregroundStyle(.white.opacity(0.6))
        }
        ChoiceRow(title: "Stabilization", options: engine.capabilities.stabilizationModes, selection: settings.value.stabilization, label: { $0.title }) { value in
            settings.update { $0.stabilization = value }
        }
        ChoiceRow(title: "Audio", options: AudioCodecChoice.allCases, selection: settings.value.audioCodec, label: { $0.title }) { value in
            settings.update { $0.audioCodec = value }
        }
        Toggle("Stereo microphone", isOn: binding(\.stereoAudio))
        Toggle("Wind noise reduction", isOn: binding(\.windNoiseReduction))
        Toggle("Burn look, grain and date stamp into SDR video", isOn: binding(\.bakeLookIntoVideo))
        Toggle("Burn letterbox bars into video", isOn: binding(\.letterboxBurnIn))
        if settings.value.colorProfile.isLog {
            Toggle("Record Log converted to Rec.709", isOn: binding(\.bakeLogToRec709))
        }
        if mode == .cinema && engine.capabilities.supportsCinematicVideo {
            Toggle("Apple Cinematic depth of field", isOn: binding(\.cinematicVideo))
        }
        Toggle("Lock focus when recording starts", isOn: binding(\.lockFocusOnRecord))
    }

    @ViewBuilder
    var photoSection: some View {
        ChoiceRow(title: "File format", options: photoFormats, selection: settings.value.photoFormat, label: { $0.title }) { value in
            settings.update { $0.photoFormat = value }
        }
        ChoiceRow(title: "Resolution", options: photoResolutions, selection: settings.value.photoResolution, label: { $0.title }) { value in
            settings.update { $0.photoResolution = value }
        }
        ChoiceRow(title: "Processing priority", options: QualityPriority.allCases, selection: settings.value.qualityPriority, label: { $0.title }) { value in
            settings.update { $0.qualityPriority = value }
        }
        if settings.value.photoFormat == .jpeg {
            SliderRow(title: "JPEG quality", value: Binding(get: { settings.value.jpegQuality }, set: { v in settings.update { $0.jpegQuality = v } }), range: 0.5...1, format: { "\(Int($0 * 100))%" })
        }
        ChoiceRow(title: "Drive", options: DriveMode.allCases, selection: settings.value.drive, label: { $0.title }) { value in
            settings.update { $0.drive = value }
        }
        if settings.value.drive == .bracket3 || settings.value.drive == .bracket5 {
            SliderRow(title: "Bracket step", value: binding(\.bracketStep), range: 0.3...3, format: { String(format: "%.1f EV", $0) })
            Toggle("Merge brackets into HDR", isOn: binding(\.mergeBracketHDR))
        }
        if settings.value.drive == .burst {
            Stepper("Burst limit: \(settings.value.burstLimit)", value: binding(\.burstLimit), in: 5...300, step: 5)
        }
        if settings.value.drive == .interval {
            SliderRow(title: "Interval", value: binding(\.intervalSeconds), range: 1...120, format: { "\(Int($0)) s" })
            Stepper("Shots: \(settings.value.intervalCount)", value: binding(\.intervalCount), in: 2...999)
        }
        ChoiceRow(title: "Self timer", options: TimerSetting.allCases, selection: settings.value.timer, label: { $0.title }) { value in
            settings.update { $0.timer = value }
        }
        if mode == .night {
            ChoiceRow(title: "Night stack frames", options: NightFrameCount.allCases, selection: settings.value.nightFrames, label: { "\($0.rawValue)" }) { value in
                settings.update { $0.nightFrames = value }
            }
        }
        if mode == .longExposure {
            ChoiceRow(title: "Long exposure style", options: StackStyle.allCases, selection: settings.value.stackStyle, label: { $0.title }) { value in
                settings.update { $0.stackStyle = value }
            }
            ChoiceRow(title: "Exposure length", options: LongExposureDuration.allCases, selection: settings.value.longExposure, label: { $0.title }) { value in
                settings.update { $0.longExposure = value }
            }
        }
        if mode == .portrait {
            SliderRow(title: "Background blur", value: binding(\.portraitBlur), range: 0.1...1, format: { String(format: "f/%.1f", 16 - $0 * 14.6) })
        }
        if engine.capabilities.supportsLivePhoto {
            Toggle("Live Photo", isOn: binding(\.livePhoto))
        }
        Toggle("Keep unedited original too", isOn: binding(\.keepOriginal))
    }

    func binding<T>(_ keyPath: WritableKeyPath<CameraSettings, T>) -> Binding<T> {
        Binding(get: { settings.value[keyPath: keyPath] }, set: { newValue in settings.update { $0[keyPath: keyPath] = newValue } })
    }
}

struct FilmCanister: View {
    let look: FilmLook
    var size: CGFloat = 56
    var selected = false

    var body: some View {
        ZStack {
            RoundedRectangle(cornerRadius: size * 0.16, style: .continuous)
                .fill(LinearGradient(colors: [look.canisterColor, look.canisterColor.opacity(0.65)], startPoint: .top, endPoint: .bottom))
            VStack(spacing: 1) {
                Text(look.code)
                    .font(.system(size: size * 0.22, weight: .heavy, design: .rounded))
                    .minimumScaleFactor(0.5)
                    .lineLimit(1)
                Rectangle()
                    .fill(Color.white.opacity(0.7))
                    .frame(height: 1.5)
                    .padding(.horizontal, size * 0.12)
                Text(look.family == .mono ? "B&W" : (look.family == .custom ? "CUBE" : "FILM"))
                    .font(.system(size: size * 0.13, weight: .bold))
            }
            .foregroundStyle(.white)
            .shadow(color: .black.opacity(0.5), radius: 1)
            .padding(4)
            HStack {
                Spacer()
                Capsule()
                    .fill(Color.black.opacity(0.35))
                    .frame(width: size * 0.12, height: size * 0.55)
            }
            .padding(.trailing, size * 0.04)
        }
        .frame(width: size * 0.82, height: size)
        .overlay(RoundedRectangle(cornerRadius: size * 0.16, style: .continuous).stroke(selected ? Palette.accent : Color.white.opacity(0.25), lineWidth: selected ? 2.5 : 1))
    }
}

struct LookPickerSheet: View {
    @EnvironmentObject var engine: CameraEngine
    @EnvironmentObject var settings: SettingsStore
    @Environment(\.dismiss) var dismiss
    @State var importing = false
    @State var importAsLog = false
    @State var importError: String? = nil

    var looks: [FilmLook] {
        LookLibrary.looks(including: settings.importedLooks)
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 14) {
                    ForEach(LookFamily.allCases) { family in
                        let items = looks.filter { $0.family == family }
                        if !items.isEmpty {
                            SectionHeader(title: family.title)
                            ScrollView(.horizontal, showsIndicators: false) {
                                HStack(spacing: 12) {
                                    ForEach(items) { look in
                                        Button {
                                            select(look)
                                        } label: {
                                            VStack(spacing: 6) {
                                                FilmCanister(look: look, size: 64, selected: look.id == settings.value.lookID)
                                                Text(look.name)
                                                    .font(.system(size: 11, weight: .semibold))
                                                    .foregroundStyle(.white)
                                                    .lineLimit(1)
                                                Text(look.subtitle)
                                                    .font(.system(size: 9))
                                                    .foregroundStyle(.white.opacity(0.55))
                                                    .lineLimit(2)
                                                    .multilineTextAlignment(.center)
                                                    .frame(width: 84)
                                            }
                                        }
                                        .buttonStyle(.plain)
                                        .contextMenu {
                                            if let lut = look.importedLUT {
                                                Button(role: .destructive) {
                                                    deleteLUT(lut)
                                                } label: {
                                                    Label("Delete LUT", systemImage: "trash")
                                                }
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }
                    SectionHeader(title: "Look strength and texture")
                    SliderRow(title: "Strength", value: binding(\.lookStrength), range: 0...1, format: { "\(Int($0 * 100))%" })
                    SliderRow(title: "Grain", value: binding(\.grain), range: 0...1, format: { "\(Int($0 * 100))" })
                    SliderRow(title: "Grain size", value: binding(\.grainSize), range: 0.6...4, format: { String(format: "%.1f", $0) })
                    SliderRow(title: "Halation", value: binding(\.halation), range: 0...1, format: { "\(Int($0 * 100))" })
                    SliderRow(title: "Diffusion bloom", value: binding(\.bloom), range: 0...1, format: { "\(Int($0 * 100))" })
                    SliderRow(title: "Vignette", value: binding(\.vignette), range: 0...1.5, format: { "\(Int($0 * 100))" })
                    SectionHeader(title: "Date stamp")
                    Toggle("Burn-in date stamp", isOn: binding(\.dateStamp))
                    if settings.value.dateStamp {
                        ChoiceRow(title: "Style", options: DateStampFormat.allCases, selection: settings.value.dateStampFormat, label: { $0.title }) { value in
                            settings.update { $0.dateStampFormat = value }
                        }
                        ChoiceRow(title: "Color", options: DateStampColor.allCases, selection: settings.value.dateStampColor, label: { $0.rawValue.capitalized }) { value in
                            settings.update { $0.dateStampColor = value }
                        }
                    }
                    SectionHeader(title: "Custom LUTs")
                    Toggle("Next import is an Apple Log LUT", isOn: $importAsLog)
                    Button {
                        importing = true
                    } label: {
                        Label("Import .cube LUT", systemImage: "square.and.arrow.down")
                            .frame(maxWidth: .infinity)
                            .padding(.vertical, 10)
                            .background(RoundedRectangle(cornerRadius: 12).fill(Color.white.opacity(0.1)))
                    }
                    .buttonStyle(.plain)
                    if let importError {
                        Text(importError)
                            .font(.system(size: 12))
                            .foregroundStyle(.red)
                    }
                }
                .padding()
            }
            .background(Color.black)
            .navigationTitle("Film Looks")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Done") { dismiss() }
                }
            }
            .fileImporter(isPresented: $importing, allowedContentTypes: [UTType(filenameExtension: "cube") ?? .data, .data, .plainText], allowsMultipleSelection: true) { result in
                handleImport(result)
            }
        }
        .preferredColorScheme(.dark)
    }

    func select(_ look: FilmLook) {
        settings.update { s in
            s.lookID = look.id
            if !look.isNone {
                s.grain = look.suggestedGrain
                s.halation = look.suggestedHalation
                s.vignette = look.suggestedVignette
                s.bloom = look.suggestedBloom
            } else {
                s.grain = 0
                s.halation = 0
                s.vignette = 0
                s.bloom = 0
            }
        }
        Haptics.click()
    }

    func handleImport(_ result: Result<[URL], Error>) {
        switch result {
        case .success(let urls):
            var imported: [ImportedLUT] = []
            for url in urls {
                do {
                    imported.append(try LUTStorage.importLUT(from: url, isLog: importAsLog))
                } catch {
                    importError = "\(url.lastPathComponent): \(error.localizedDescription)"
                }
            }
            if !imported.isEmpty {
                settings.importedLooks.append(contentsOf: imported)
                if let first = imported.first {
                    settings.update { $0.lookID = first.id }
                }
                importError = nil
            }
        case .failure(let error):
            importError = error.localizedDescription
        }
    }

    func deleteLUT(_ lut: ImportedLUT) {
        LUTStorage.delete(lut)
        settings.importedLooks.removeAll { $0.id == lut.id }
        if settings.value.lookID == lut.id {
            settings.update { $0.lookID = "none" }
        }
    }

    func binding<T>(_ keyPath: WritableKeyPath<CameraSettings, T>) -> Binding<T> {
        Binding(get: { settings.value[keyPath: keyPath] }, set: { newValue in settings.update { $0[keyPath: keyPath] = newValue } })
    }
}

struct AssistSettingsForm: View {
    @EnvironmentObject var engine: CameraEngine
    @EnvironmentObject var settings: SettingsStore

    func binding<T>(_ keyPath: WritableKeyPath<CameraSettings, T>) -> Binding<T> {
        Binding(get: { settings.value[keyPath: keyPath] }, set: { newValue in settings.update { $0[keyPath: keyPath] = newValue } })
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            SectionHeader(title: "Framing")
            ChoiceRow(title: "Grid", options: GridStyle.allCases, selection: settings.value.grid, label: { $0.title }) { value in
                settings.update { $0.grid = value }
            }
            ChoiceRow(title: "Aspect ratio", options: AspectRatioChoice.all, selection: settings.value.aspect, label: { $0.label }) { value in
                settings.update { $0.aspect = value }
            }
            ChoiceRow(title: "Anamorphic de-squeeze", options: AnamorphicSqueeze.allCases, selection: settings.value.anamorphic, label: { $0.title }) { value in
                settings.update { $0.anamorphic = value }
            }
            Toggle("Horizon level", isOn: binding(\.showLevel))
            SectionHeader(title: "Exposure tools")
            ChoiceRow(title: "Scope", options: ScopeKind.allCases, selection: settings.value.scope, label: { $0.title }) { value in
                settings.update { $0.scope = value }
            }
            ChoiceRow(title: "Exposure assist", options: ExposureAssist.allCases, selection: settings.value.exposureAssist, label: { $0.title }) { value in
                settings.update { $0.exposureAssist = value }
            }
            if settings.value.exposureAssist == .zebras {
                SliderRow(title: "Zebra threshold", value: binding(\.zebraThreshold), range: 0.7...1, format: { "\(Int($0 * 100)) IRE" })
            }
            if settings.value.exposureAssist == .falseColor {
                HStack(spacing: 4) {
                    legend(Color(red: 0.45, green: 0.1, blue: 0.65), "Black")
                    legend(Color(red: 0.1, green: 0.3, blue: 0.95), "Under")
                    legend(Color(red: 0.2, green: 0.75, blue: 0.25), "18% gray")
                    legend(Color(red: 1.0, green: 0.55, blue: 0.7), "Skin")
                    legend(Color(red: 1.0, green: 0.9, blue: 0.1), "Bright")
                    legend(.red, "Clip")
                }
            }
            Picker("ISO ceiling in auto", selection: binding(\.autoISOLimit)) {
                Text("Device max").tag(Float(0))
                ForEach([400, 800, 1600, 3200, 6400].map { Float($0) }, id: \.self) { value in
                    Text("ISO \(Int(value))").tag(value)
                }
            }
            SectionHeader(title: "Focus tools")
            ChoiceRow(title: "Focus assist", options: FocusAssistMode.allCases, selection: settings.value.focusAssist, label: { $0.title }) { value in
                settings.update { $0.focusAssist = value }
            }
            if settings.value.focusAssist.showsPeaking {
                ChoiceRow(title: "Peaking color", options: PeakingColor.allCases, selection: settings.value.peakingColor, label: { $0.rawValue.capitalized }) { value in
                    settings.update { $0.peakingColor = value }
                }
                SliderRow(title: "Peaking sensitivity", value: binding(\.peakingSensitivity), range: 0...1, format: { "\(Int($0 * 100))%" })
            }
            Toggle("Face-driven autofocus and exposure", isOn: binding(\.faceDrivenAF))
            Toggle("Smooth autofocus for video", isOn: binding(\.smoothAutofocus))
            SectionHeader(title: "Lenses")
            Toggle("Lock lens (no automatic switching)", isOn: binding(\.lockLens))
            Toggle("Auto macro switching", isOn: binding(\.autoMacro))
            Toggle("Low-light boost", isOn: binding(\.lowLightBoost))
            HStack {
                Button {
                    engine.showVideoEffects()
                } label: {
                    Label("Video effects", systemImage: "sparkles.rectangle.stack")
                }
                Spacer()
                if engine.capabilities.supportsCenterStage {
                    Button {
                        engine.toggleCenterStage()
                    } label: {
                        Label("Center Stage", systemImage: "person.crop.rectangle")
                    }
                }
            }
            .font(.system(size: 13, weight: .semibold))
            SectionHeader(title: "Capture")
            Toggle("Mirror front camera", isOn: binding(\.mirrorFront))
            Toggle("Shutter sound", isOn: binding(\.shutterSound))
                .disabled(!engine.capabilities.supportsShutterSoundSuppression)
            Toggle("Volume buttons and Camera Control trigger shutter", isOn: binding(\.hardwareShutter))
            Toggle("Save location", isOn: binding(\.geotag))
            Toggle("Save into the Lumora album", isOn: binding(\.saveToAlbum))
            Toggle("Audio meters", isOn: binding(\.audioMeters))
            Toggle("Haptics", isOn: binding(\.haptics))
        }
        .tint(Palette.accent)
    }

    func legend(_ color: Color, _ title: String) -> some View {
        VStack(spacing: 2) {
            RoundedRectangle(cornerRadius: 2).fill(color).frame(height: 8)
            Text(title).font(.system(size: 8)).foregroundStyle(.white.opacity(0.7))
        }
        .frame(maxWidth: .infinity)
    }
}

struct QuickSettingsSheet: View {
    @Environment(\.dismiss) var dismiss

    var body: some View {
        NavigationStack {
            ScrollView {
                AssistSettingsForm()
                    .padding()
            }
            .background(Color.black)
            .navigationTitle("Camera Settings")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Done") { dismiss() }
                }
            }
        }
        .preferredColorScheme(.dark)
    }
}
