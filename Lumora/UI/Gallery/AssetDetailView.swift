import AVKit
import CoreImage
import CoreLocation
import ImageIO
import Photos
import SwiftUI
import UIKit

final class PhotoEditorModel: ObservableObject {
    let asset: PHAsset
    @Published var preview: UIImage? = nil
    @Published var original: UIImage? = nil
    @Published var adjustments = PhotoAdjustments()
    @Published var lookID = "none"
    @Published var lookStrength: Double = 1
    @Published var grain: Double = 0
    @Published var halation: Double = 0
    @Published var bloom: Double = 0
    @Published var vignette: Double = 0
    @Published var cropAspect: AspectRatioChoice? = nil
    @Published var dateStamp = false
    @Published var stampColor: DateStampColor = .orange
    @Published var stampFormat: DateStampFormat = .classicTime
    @Published var portraitBlur: Double = 0
    @Published var upscaleFactor: Double = 1
    @Published var enhance = true
    @Published var busy = false
    @Published var message: String? = nil
    @Published var info: [(String, String)] = []
    @Published var sourceSize: CGSize = .zero
    @Published var showOriginal = false

    var importedLooks: [ImportedLUT] = []
    private var source: CIImage?
    private var previewBase: CIImage?
    private var location: CLLocation?
    private let queue = DispatchQueue(label: "lumora.editor", qos: .userInitiated)
    private var pending: DispatchWorkItem?

    init(asset: PHAsset) {
        self.asset = asset
        self.location = asset.location
    }

    var isEdited: Bool {
        if !adjustments.isIdentity { return true }
        if lookID != "none" { return true }
        if cropAspect != nil || dateStamp { return true }
        if portraitBlur > 0.01 || upscaleFactor > 1.01 { return true }
        let texture: [Double] = [grain, halation, bloom, vignette]
        return texture.contains { $0 > 0.001 }
    }

    func load() {
        let options = PHImageRequestOptions()
        options.isNetworkAccessAllowed = true
        options.deliveryMode = .highQualityFormat
        options.version = .current
        PHImageManager.default().requestImageDataAndOrientation(for: asset, options: options) { [weak self] data, _, _, _ in
            guard let self, let data else { return }
            self.queue.async {
                guard let image = CIImage(data: data, options: [.applyOrientationProperty: true]) else { return }
                let extent = image.extent
                let normalized = image.transformed(by: CGAffineTransform(translationX: -extent.minX, y: -extent.minY))
                self.source = normalized
                let scale = min(1, 1600 / max(extent.width, extent.height))
                let small = normalized.transformed(by: CGAffineTransform(scaleX: scale, y: scale))
                if let cg = ImagePipeline.shared.context.createCGImage(small, from: small.extent) {
                    self.previewBase = CIImage(cgImage: cg)
                    let ui = UIImage(cgImage: cg)
                    let infoRows = PhotoEditorModel.describe(properties: image.properties, size: extent.size, bytes: data.count, asset: self.asset)
                    DispatchQueue.main.async {
                        self.original = ui
                        self.preview = ui
                        self.sourceSize = extent.size
                        self.info = infoRows
                    }
                }
            }
        }
    }

    static func describe(properties: [String: Any], size: CGSize, bytes: Int, asset: PHAsset) -> [(String, String)] {
        var rows: [(String, String)] = []
        rows.append(("Dimensions", "\(Int(size.width)) × \(Int(size.height)) · \(String(format: "%.1f", size.width * size.height / 1_000_000)) MP"))
        rows.append(("File size", Fmt.bytes(Int64(bytes))))
        if let date = asset.creationDate {
            rows.append(("Captured", DateFormatter.localizedString(from: date, dateStyle: .medium, timeStyle: .short)))
        }
        if let tiff = properties[kCGImagePropertyTIFFDictionary as String] as? [String: Any] {
            if let make = tiff[kCGImagePropertyTIFFMake as String] as? String, let model = tiff[kCGImagePropertyTIFFModel as String] as? String {
                rows.append(("Camera", "\(make) \(model)"))
            }
            if let software = tiff[kCGImagePropertyTIFFSoftware as String] as? String {
                rows.append(("Software", software))
            }
        }
        if let exif = properties[kCGImagePropertyExifDictionary as String] as? [String: Any] {
            if let lens = exif[kCGImagePropertyExifLensModel as String] as? String {
                rows.append(("Lens", lens))
            }
            if let isoValues = exif[kCGImagePropertyExifISOSpeedRatings as String] as? [NSNumber], let first = isoValues.first {
                rows.append(("ISO", first.stringValue))
            }
            if let exposure = exif[kCGImagePropertyExifExposureTime as String] as? Double {
                rows.append(("Shutter", Fmt.shutter(exposure)))
            }
            if let aperture = exif[kCGImagePropertyExifFNumber as String] as? Double {
                rows.append(("Aperture", String(format: "f/%.2f", aperture)))
            }
            if let focal = exif[kCGImagePropertyExifFocalLenIn35mmFilm as String] as? Int {
                rows.append(("Focal length", "\(focal) mm equiv."))
            }
            if let bias = exif[kCGImagePropertyExifExposureBiasValue as String] as? Double {
                rows.append(("Exposure bias", String(format: "%+.1f EV", bias)))
            }
            if let comment = exif[kCGImagePropertyExifUserComment as String] as? String {
                rows.append(("Note", comment))
            }
        }
        if let profile = properties[kCGImagePropertyProfileName as String] as? String {
            rows.append(("Color profile", profile))
        }
        if let location = asset.location {
            rows.append(("Location", String(format: "%.5f, %.5f", location.coordinate.latitude, location.coordinate.longitude)))
        }
        return rows
    }

    func effects(for date: Date?) -> EffectSettings {
        var e = EffectSettings()
        e.look = LookLibrary.look(id: lookID, imported: importedLooks)
        e.lookStrength = lookStrength
        e.grain = grain
        e.halation = halation
        e.bloom = bloom
        e.vignette = vignette
        e.cropAspect = cropAspect
        if dateStamp {
            e.dateStamp = DateStampConfig(color: stampColor, format: stampFormat, date: date ?? Date())
        }
        return e
    }

    func render(_ base: CIImage, full: Bool) -> CIImage {
        var image = base
        if portraitBlur > 0.01, let blurred = ImagePipeline.shared.portraitBlur(image, amount: portraitBlur) {
            image = blurred
        }
        image = ImagePipeline.shared.adjust(image, with: adjustments)
        image = ImagePipeline.shared.process(image, effects: effects(for: asset.creationDate), seed: 11)
        if full && upscaleFactor > 1.01 {
            image = ImagePipeline.shared.upscale(image, factor: upscaleFactor, enhance: enhance)
        } else if !full && upscaleFactor > 1.01 && enhance {
            image = ImagePipeline.shared.adjust(image, with: PhotoAdjustments(sharpness: 0.35))
        }
        return image
    }

    func schedulePreview() {
        pending?.cancel()
        let work = DispatchWorkItem { [weak self] in
            guard let self, let base = self.previewBase else { return }
            let rendered = self.render(base, full: false)
            let extent = rendered.extent
            guard let cg = ImagePipeline.shared.context.createCGImage(rendered, from: extent) else { return }
            let image = UIImage(cgImage: cg)
            DispatchQueue.main.async {
                self.preview = image
            }
        }
        pending = work
        queue.asyncAfter(deadline: .now() + 0.05, execute: work)
    }

    func reset() {
        adjustments = PhotoAdjustments()
        lookID = "none"
        lookStrength = 1
        grain = 0
        halation = 0
        bloom = 0
        vignette = 0
        cropAspect = nil
        dateStamp = false
        portraitBlur = 0
        upscaleFactor = 1
        schedulePreview()
    }

    func save(format: OutputImageFormat, completion: @escaping (Bool) -> Void) {
        guard let source else {
            completion(false)
            return
        }
        busy = true
        let location = self.location
        queue.async {
            let rendered = self.render(source, full: true)
            let data = ImagePipeline.shared.encode(rendered, format: format, quality: 0.93, properties: source.properties)
            guard let data else {
                DispatchQueue.main.async {
                    self.busy = false
                    self.message = "Could not encode the image"
                    completion(false)
                }
                return
            }
            MediaSaver.savePhoto(data: data, uti: format.uti, location: location, useAlbum: true) { success, _ in
                DispatchQueue.main.async {
                    self.busy = false
                    self.message = success ? "Saved a new copy (\(Int(rendered.extent.width))×\(Int(rendered.extent.height)))" : "Saving failed"
                    completion(success)
                }
            }
        }
    }
}

final class VideoEditorModel: ObservableObject {
    let asset: PHAsset
    @Published var url: URL? = nil
    @Published var player: AVPlayer? = nil
    @Published var busy = false
    @Published var message: String? = nil
    @Published var lookID = "none"
    @Published var target: VideoExportTarget = .original
    @Published var speed: Double = 1
    @Published var enhance = true
    @Published var info: [(String, String)] = []
    let box = ExportBox()
    var importedLooks: [ImportedLUT] = []

    init(asset: PHAsset) {
        self.asset = asset
    }

    func load() {
        let options = PHVideoRequestOptions()
        options.isNetworkAccessAllowed = true
        options.deliveryMode = .highQualityFormat
        options.version = .current
        PHImageManager.default().requestAVAsset(forVideo: asset, options: options) { [weak self] avAsset, _, _ in
            guard let self, let urlAsset = avAsset as? AVURLAsset else { return }
            let url = urlAsset.url
            Task {
                var rows: [(String, String)] = []
                if let track = try? await urlAsset.loadTracks(withMediaType: .video).first {
                    let size = (try? await track.load(.naturalSize)) ?? .zero
                    let fps = (try? await track.load(.nominalFrameRate)) ?? 0
                    let rate = (try? await track.load(.estimatedDataRate)) ?? 0
                    rows.append(("Resolution", "\(Int(size.width)) × \(Int(size.height))"))
                    rows.append(("Frame rate", "\(Fmt.fps(Double(fps))) fps"))
                    rows.append(("Bitrate", "\(Int(rate / 1_000_000)) Mbps"))
                    if let descriptions = try? await track.load(.formatDescriptions), let first = descriptions.first {
                        let subtype = CMFormatDescriptionGetMediaSubType(first)
                        let chars = [24, 16, 8, 0].map { Character(UnicodeScalar(UInt8((subtype >> UInt32($0)) & 0xFF))) }
                        rows.append(("Codec", String(chars)))
                    }
                }
                rows.append(("Duration", Fmt.duration(self.asset.duration)))
                let finalRows = rows
                await MainActor.run {
                    self.url = url
                    self.player = AVPlayer(url: url)
                    self.info = finalRows
                }
            }
        }
    }

    func export(completion: @escaping (Bool) -> Void) {
        guard let url else { return }
        busy = true
        message = nil
        let look = LookLibrary.look(id: lookID, imported: importedLooks)
        var lookEffects = EffectSettings()
        lookEffects.look = look
        let effects: EffectSettings? = look.isNone ? nil : lookEffects
        let target = self.target
        let speed = self.speed
        let enhance = self.enhance
        let location = asset.location
        let box = self.box
        Task {
            do {
                let output = try await VideoTools.process(sourceURL: url, effects: effects, target: target, speed: speed, enhance: enhance, box: box)
                MediaSaver.saveVideo(url: output, location: location, useAlbum: true) { success, _ in
                    try? FileManager.default.removeItem(at: output)
                    DispatchQueue.main.async {
                        self.busy = false
                        self.message = success ? "Exported a new video" : "Saving failed"
                        completion(success)
                    }
                }
            } catch {
                await MainActor.run {
                    self.busy = false
                    self.message = error.localizedDescription
                    completion(false)
                }
            }
        }
    }

    func cancelExport() {
        box.session?.cancelExport()
    }

    func extractFrame() {
        guard let url, let player else { return }
        let seconds = CMTimeGetSeconds(player.currentTime())
        let location = asset.location
        Task {
            guard let cg = await VideoTools.frame(from: url, at: seconds.isFinite ? seconds : 0) else { return }
            let image = CIImage(cgImage: cg)
            guard let data = ImagePipeline.shared.encode(image, format: .heif, quality: 0.95, properties: nil) else { return }
            MediaSaver.savePhoto(data: data, uti: OutputImageFormat.heif.uti, location: location, useAlbum: true) { success, _ in
                DispatchQueue.main.async {
                    self.message = success ? "Frame saved as a photo" : "Saving failed"
                }
            }
        }
    }
}

enum EditorPanel: String, CaseIterable, Identifiable {
    case adjust
    case looks
    case crop
    case upscale
    case portrait
    case stamp
    case info

    var id: String { rawValue }

    var title: String {
        switch self {
        case .adjust: return "Adjust"
        case .looks: return "Looks"
        case .crop: return "Crop"
        case .upscale: return "Upscale"
        case .portrait: return "Portrait"
        case .stamp: return "Date"
        case .info: return "Info"
        }
    }

    var symbol: String {
        switch self {
        case .adjust: return "slider.horizontal.3"
        case .looks: return "camera.filters"
        case .crop: return "crop"
        case .upscale: return "arrow.up.left.and.arrow.down.right"
        case .portrait: return "f.cursive.circle"
        case .stamp: return "calendar"
        case .info: return "info.circle"
        }
    }
}

struct AssetDetailView: View {
    let asset: PHAsset
    let onDelete: () -> Void
    @Environment(\.dismiss) var dismiss
    @EnvironmentObject var settings: SettingsStore

    var body: some View {
        Group {
            if asset.mediaType == .video {
                VideoDetailView(model: VideoEditorModel(asset: asset), onDelete: onDelete, close: { dismiss() })
            } else {
                PhotoDetailView(model: PhotoEditorModel(asset: asset), onDelete: onDelete, close: { dismiss() })
            }
        }
        .preferredColorScheme(.dark)
    }
}

struct PhotoDetailView: View {
    @StateObject var model: PhotoEditorModel
    let onDelete: () -> Void
    let close: () -> Void
    @EnvironmentObject var settings: SettingsStore
    @State var panel: EditorPanel = .adjust
    @State var saveFormat: OutputImageFormat = .heif
    @State var confirmDelete = false
    @State var zoom: CGFloat = 1

    init(model: PhotoEditorModel, onDelete: @escaping () -> Void, close: @escaping () -> Void) {
        _model = StateObject(wrappedValue: model)
        self.onDelete = onDelete
        self.close = close
    }

    var body: some View {
        VStack(spacing: 0) {
            header
            ZStack {
                Color.black
                if let image = model.showOriginal ? model.original : model.preview {
                    Image(uiImage: image)
                        .resizable()
                        .scaledToFit()
                        .scaleEffect(zoom)
                        .gesture(MagnifyGesture().onChanged { zoom = max(1, min($0.magnification, 6)) }.onEnded { _ in withAnimation { zoom = 1 } })
                } else {
                    ProgressView().tint(.white)
                }
                if model.busy {
                    ProgressView("Rendering full resolution…")
                        .padding(20)
                        .glassCard()
                }
                if let message = model.message {
                    VStack {
                        Text(message)
                            .font(.system(size: 13, weight: .medium))
                            .glassCapsule(padding: 12)
                            .padding(.top, 8)
                        Spacer()
                    }
                }
            }
            .frame(maxHeight: .infinity)
            .onLongPressGesture(minimumDuration: 0.2, maximumDistance: 30, pressing: { pressing in
                model.showOriginal = pressing
            }, perform: {})
            panelContent
                .frame(height: 190)
            panelPicker
        }
        .background(Color.black)
        .onAppear {
            model.importedLooks = settings.importedLooks
            model.load()
        }
        .confirmationDialog("Delete this photo?", isPresented: $confirmDelete, titleVisibility: .visible) {
            Button("Delete", role: .destructive) {
                onDelete()
            }
        }
    }

    var header: some View {
        HStack {
            Button {
                close()
            } label: {
                Image(systemName: "xmark")
                    .font(.system(size: 17, weight: .semibold))
                    .frame(width: 40, height: 40)
            }
            Spacer()
            if let preview = model.preview {
                ShareLink(item: Image(uiImage: preview), preview: SharePreview("Lumora photo", image: Image(uiImage: preview))) {
                    Image(systemName: "square.and.arrow.up")
                        .font(.system(size: 17, weight: .semibold))
                        .frame(width: 40, height: 40)
                }
            }
            Button {
                confirmDelete = true
            } label: {
                Image(systemName: "trash")
                    .font(.system(size: 17, weight: .semibold))
                    .frame(width: 40, height: 40)
            }
            Button {
                model.reset()
            } label: {
                Text("Reset")
                    .font(.system(size: 14, weight: .semibold))
            }
            .disabled(!model.isEdited)
            Menu {
                Picker("Format", selection: $saveFormat) {
                    ForEach(OutputImageFormat.allCases) { format in
                        Text(format.rawValue.uppercased()).tag(format)
                    }
                }
            } label: {
                Text(saveFormat.rawValue.uppercased())
                    .font(.system(size: 12, weight: .bold, design: .monospaced))
                    .padding(.horizontal, 8)
            }
            Button {
                model.save(format: saveFormat) { _ in }
            } label: {
                Text("Save Copy")
                    .font(.system(size: 14, weight: .bold))
                    .foregroundStyle(.black)
                    .padding(.horizontal, 12)
                    .padding(.vertical, 7)
                    .background(Capsule().fill(Palette.accent))
            }
            .disabled(model.busy || !model.isEdited)
        }
        .foregroundStyle(.white)
        .padding(.horizontal, 10)
        .frame(height: 50)
    }

    var panelPicker: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 4) {
                ForEach(EditorPanel.allCases) { item in
                    Button {
                        panel = item
                        Haptics.click()
                    } label: {
                        VStack(spacing: 3) {
                            Image(systemName: item.symbol)
                                .font(.system(size: 17))
                            Text(item.title)
                                .font(.system(size: 10, weight: .semibold))
                        }
                        .foregroundStyle(panel == item ? Palette.accent : Color.white.opacity(0.75))
                        .frame(width: 62, height: 50)
                    }
                    .buttonStyle(.plain)
                }
            }
            .padding(.horizontal, 8)
        }
        .frame(height: 60)
        .background(Color.white.opacity(0.04))
    }

    func adjustBinding(_ keyPath: WritableKeyPath<PhotoAdjustments, Double>) -> Binding<Double> {
        Binding(get: { model.adjustments[keyPath: keyPath] }, set: { value in
            model.adjustments[keyPath: keyPath] = value
            model.schedulePreview()
        })
    }

    func modelBinding(_ keyPath: ReferenceWritableKeyPath<PhotoEditorModel, Double>) -> Binding<Double> {
        Binding(get: { model[keyPath: keyPath] }, set: { value in
            model[keyPath: keyPath] = value
            model.schedulePreview()
        })
    }

    @ViewBuilder
    var panelContent: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 8) {
                switch panel {
                case .adjust:
                    SliderRow(title: "Exposure", value: adjustBinding(\.exposure), range: -2...2, format: { String(format: "%+.2f", $0) })
                    SliderRow(title: "Contrast", value: adjustBinding(\.contrast), range: -1...1, format: { String(format: "%+.2f", $0) })
                    SliderRow(title: "Saturation", value: adjustBinding(\.saturation), range: -1...1, format: { String(format: "%+.2f", $0) })
                    SliderRow(title: "Warmth", value: adjustBinding(\.warmth), range: -1...1, format: { String(format: "%+.2f", $0) })
                    SliderRow(title: "Tint", value: adjustBinding(\.tint), range: -1...1, format: { String(format: "%+.2f", $0) })
                    SliderRow(title: "Highlights", value: adjustBinding(\.highlights), range: 0...1, format: { String(format: "%.2f", $0) })
                    SliderRow(title: "Shadows", value: adjustBinding(\.shadows), range: 0...1, format: { String(format: "%.2f", $0) })
                    SliderRow(title: "Clarity", value: adjustBinding(\.clarity), range: 0...1, format: { String(format: "%.2f", $0) })
                    SliderRow(title: "Sharpness", value: adjustBinding(\.sharpness), range: 0...1, format: { String(format: "%.2f", $0) })
                    SliderRow(title: "Noise reduction", value: adjustBinding(\.noiseReduction), range: 0...1, format: { String(format: "%.2f", $0) })
                case .looks:
                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(spacing: 10) {
                            ForEach(LookLibrary.looks(including: settings.importedLooks)) { look in
                                Button {
                                    model.lookID = look.id
                                    model.grain = look.suggestedGrain
                                    model.halation = look.suggestedHalation
                                    model.vignette = look.suggestedVignette
                                    model.bloom = look.suggestedBloom
                                    model.schedulePreview()
                                    Haptics.click()
                                } label: {
                                    VStack(spacing: 4) {
                                        FilmCanister(look: look, size: 52, selected: model.lookID == look.id)
                                        Text(look.name)
                                            .font(.system(size: 10, weight: .semibold))
                                            .foregroundStyle(.white)
                                            .lineLimit(1)
                                    }
                                }
                                .buttonStyle(.plain)
                            }
                        }
                    }
                    SliderRow(title: "Strength", value: modelBinding(\.lookStrength), range: 0...1, format: { "\(Int($0 * 100))%" })
                    SliderRow(title: "Grain", value: modelBinding(\.grain), range: 0...1, format: { "\(Int($0 * 100))" })
                    SliderRow(title: "Halation", value: modelBinding(\.halation), range: 0...1, format: { "\(Int($0 * 100))" })
                    SliderRow(title: "Bloom", value: modelBinding(\.bloom), range: 0...1, format: { "\(Int($0 * 100))" })
                    SliderRow(title: "Vignette", value: modelBinding(\.vignette), range: 0...1.5, format: { "\(Int($0 * 100))" })
                case .crop:
                    ChoiceRow(title: "Aspect ratio", options: ["Original"] + AspectRatioChoice.all.map { $0.label }, selection: model.cropAspect?.label ?? "Original", label: { $0 }) { label in
                        model.cropAspect = AspectRatioChoice.all.first { $0.label == label }
                        model.schedulePreview()
                    }
                    SliderRow(title: "Straighten", value: adjustBinding(\.straighten), range: -15...15, format: { String(format: "%+.1f°", $0) })
                case .upscale:
                    ChoiceRow(title: "Upscale factor", options: [1.0, 1.5, 2.0, 3.0, 4.0], selection: model.upscaleFactor, label: { $0 == 1 ? "Off" : String(format: "%.1f×", $0) }) { value in
                        model.upscaleFactor = value
                        model.schedulePreview()
                    }
                    Toggle("Detail enhancement (denoise + edge-aware sharpening)", isOn: Binding(get: { model.enhance }, set: { model.enhance = $0; model.schedulePreview() }))
                        .font(.system(size: 13))
                    if model.sourceSize != .zero {
                        let w = Int(model.sourceSize.width * model.upscaleFactor)
                        let h = Int(model.sourceSize.height * model.upscaleFactor)
                        Text("Output: \(w) × \(h) · \(String(format: "%.1f", Double(w * h) / 1_000_000)) MP")
                            .font(.system(size: 12, design: .monospaced))
                            .foregroundStyle(Palette.accent)
                    }
                case .portrait:
                    SliderRow(title: "Background blur", value: modelBinding(\.portraitBlur), range: 0...1, format: { $0 < 0.01 ? "Off" : String(format: "f/%.1f", 16 - $0 * 14.6) })
                    Text("Separates people (or the main subject) from the background with on-device segmentation.")
                        .font(.system(size: 11))
                        .foregroundStyle(.white.opacity(0.6))
                case .stamp:
                    Toggle("Burn-in date stamp", isOn: Binding(get: { model.dateStamp }, set: { model.dateStamp = $0; model.schedulePreview() }))
                    ChoiceRow(title: "Style", options: DateStampFormat.allCases, selection: model.stampFormat, label: { $0.title }) { value in
                        model.stampFormat = value
                        model.schedulePreview()
                    }
                    ChoiceRow(title: "Color", options: DateStampColor.allCases, selection: model.stampColor, label: { $0.rawValue.capitalized }) { value in
                        model.stampColor = value
                        model.schedulePreview()
                    }
                case .info:
                    ForEach(Array(model.info.enumerated()), id: \.offset) { _, row in
                        HStack {
                            Text(row.0)
                                .foregroundStyle(.white.opacity(0.6))
                            Spacer()
                            Text(row.1)
                                .foregroundStyle(.white)
                                .multilineTextAlignment(.trailing)
                        }
                        .font(.system(size: 13))
                    }
                }
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 8)
        }
        .tint(Palette.accent)
    }
}

struct VideoDetailView: View {
    @StateObject var model: VideoEditorModel
    let onDelete: () -> Void
    let close: () -> Void
    @EnvironmentObject var settings: SettingsStore
    @State var confirmDelete = false

    init(model: VideoEditorModel, onDelete: @escaping () -> Void, close: @escaping () -> Void) {
        _model = StateObject(wrappedValue: model)
        self.onDelete = onDelete
        self.close = close
    }

    var body: some View {
        VStack(spacing: 0) {
            HStack {
                Button {
                    model.player?.pause()
                    close()
                } label: {
                    Image(systemName: "xmark")
                        .font(.system(size: 17, weight: .semibold))
                        .frame(width: 40, height: 40)
                }
                Spacer()
                if let url = model.url {
                    ShareLink(item: url) {
                        Image(systemName: "square.and.arrow.up")
                            .font(.system(size: 17, weight: .semibold))
                            .frame(width: 40, height: 40)
                    }
                }
                Button {
                    confirmDelete = true
                } label: {
                    Image(systemName: "trash")
                        .font(.system(size: 17, weight: .semibold))
                        .frame(width: 40, height: 40)
                }
            }
            .foregroundStyle(.white)
            .padding(.horizontal, 10)
            .frame(height: 50)
            ZStack {
                Color.black
                if let player = model.player {
                    VideoPlayer(player: player)
                } else {
                    ProgressView().tint(.white)
                }
                if model.busy {
                    VStack(spacing: 10) {
                        ProgressView("Exporting…")
                        Button("Cancel") {
                            model.cancelExport()
                        }
                    }
                    .padding(20)
                    .glassCard()
                }
            }
            .frame(maxHeight: .infinity)
            ScrollView {
                VStack(alignment: .leading, spacing: 10) {
                    if let message = model.message {
                        Text(message)
                            .font(.system(size: 12, weight: .semibold))
                            .foregroundStyle(Palette.accent)
                    }
                    ChoiceRow(title: "Upscale / resize", options: VideoExportTarget.allCases, selection: model.target, label: { $0.title }) { value in
                        model.target = value
                    }
                    ChoiceRow(title: "Speed", options: [0.25, 0.5, 1.0, 2.0, 4.0], selection: model.speed, label: { $0 == 1 ? "1×" : String(format: "%g×", $0) }) { value in
                        model.speed = value
                    }
                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(spacing: 10) {
                            ForEach(LookLibrary.looks(including: settings.importedLooks)) { look in
                                Button {
                                    model.lookID = look.id
                                    Haptics.click()
                                } label: {
                                    VStack(spacing: 4) {
                                        FilmCanister(look: look, size: 44, selected: model.lookID == look.id)
                                        Text(look.name)
                                            .font(.system(size: 9, weight: .semibold))
                                            .foregroundStyle(.white)
                                            .lineLimit(1)
                                    }
                                }
                                .buttonStyle(.plain)
                            }
                        }
                    }
                    Toggle("Detail enhancement", isOn: $model.enhance)
                        .font(.system(size: 13))
                    HStack {
                        Button {
                            model.extractFrame()
                        } label: {
                            Label("Save frame", systemImage: "photo")
                                .font(.system(size: 13, weight: .semibold))
                                .padding(.horizontal, 12)
                                .padding(.vertical, 8)
                                .background(Capsule().fill(Color.white.opacity(0.1)))
                        }
                        Spacer()
                        Button {
                            model.export { _ in }
                        } label: {
                            Text("Export Copy")
                                .font(.system(size: 14, weight: .bold))
                                .foregroundStyle(.black)
                                .padding(.horizontal, 16)
                                .padding(.vertical, 9)
                                .background(Capsule().fill(Palette.accent))
                        }
                        .disabled(model.busy || model.url == nil)
                    }
                    ForEach(Array(model.info.enumerated()), id: \.offset) { _, row in
                        HStack {
                            Text(row.0).foregroundStyle(.white.opacity(0.6))
                            Spacer()
                            Text(row.1).foregroundStyle(.white)
                        }
                        .font(.system(size: 13))
                    }
                }
                .padding(16)
            }
            .frame(height: 280)
            .tint(Palette.accent)
            .foregroundStyle(.white)
        }
        .background(Color.black)
        .onAppear {
            model.importedLooks = settings.importedLooks
            model.load()
        }
        .confirmationDialog("Delete this video?", isPresented: $confirmDelete, titleVisibility: .visible) {
            Button("Delete", role: .destructive) {
                model.player?.pause()
                onDelete()
            }
        }
    }
}
