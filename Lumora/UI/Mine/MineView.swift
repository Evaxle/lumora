import AVFoundation
import SwiftUI
import UIKit

struct MineView: View {
    @EnvironmentObject var engine: CameraEngine
    @EnvironmentObject var settings: SettingsStore
    @State var newPresetName = ""
    @State var showNamePrompt = false
    @State var confirmReset = false

    var appVersion: String {
        let version = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "1.0"
        let build = Bundle.main.object(forInfoDictionaryKey: "CFBundleVersion") as? String ?? "1"
        return "\(version) (\(build))"
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 18) {
                    header
                    presetsSection
                    AssistSettingsForm()
                    deviceSection
                    storageSection
                    helpSection
                    Button(role: .destructive) {
                        confirmReset = true
                    } label: {
                        Text("Reset all camera settings")
                            .frame(maxWidth: .infinity)
                            .padding(.vertical, 12)
                            .background(RoundedRectangle(cornerRadius: 12).fill(Color.red.opacity(0.15)))
                    }
                    .buttonStyle(.plain)
                    .foregroundStyle(.red)
                }
                .padding()
            }
            .background(Color.black)
            .navigationTitle("Mine")
            .navigationBarTitleDisplayMode(.inline)
            .alert("Save preset", isPresented: $showNamePrompt) {
                TextField("Preset name", text: $newPresetName)
                Button("Save") {
                    let name = newPresetName.trimmingCharacters(in: .whitespaces)
                    settings.savePreset(named: name.isEmpty ? "My Preset" : name, symbol: "star")
                    newPresetName = ""
                    Haptics.success()
                }
                Button("Cancel", role: .cancel) {}
            }
            .confirmationDialog("Reset every setting to defaults?", isPresented: $confirmReset, titleVisibility: .visible) {
                Button("Reset", role: .destructive) {
                    settings.resetAll()
                }
            }
        }
        .preferredColorScheme(.dark)
    }

    var header: some View {
        HStack(spacing: 14) {
            ZStack {
                RoundedRectangle(cornerRadius: 16, style: .continuous)
                    .fill(LinearGradient(colors: [Color(red: 0.1, green: 0.1, blue: 0.14), Color(red: 0.2, green: 0.18, blue: 0.3)], startPoint: .topLeading, endPoint: .bottomTrailing))
                Circle()
                    .stroke(Palette.ai, lineWidth: 5)
                    .frame(width: 38, height: 38)
                Circle()
                    .fill(Palette.accent)
                    .frame(width: 10, height: 10)
            }
            .frame(width: 64, height: 64)
            VStack(alignment: .leading, spacing: 3) {
                Text("Lumora")
                    .font(.system(size: 24, weight: .bold, design: .rounded))
                Text("Pro camera · AI compose · film looks")
                    .font(.system(size: 12))
                    .foregroundStyle(.white.opacity(0.6))
                Text("Version \(appVersion)")
                    .font(.system(size: 11, design: .monospaced))
                    .foregroundStyle(.white.opacity(0.45))
            }
            Spacer()
        }
    }

    var presetsSection: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                SectionHeader(title: "Presets")
                Button {
                    showNamePrompt = true
                } label: {
                    Label("Save current", systemImage: "plus.circle.fill")
                        .font(.system(size: 12, weight: .semibold))
                        .foregroundStyle(Palette.accent)
                }
            }
            ForEach(settings.presets) { preset in
                HStack {
                    Image(systemName: preset.symbol)
                        .frame(width: 26)
                        .foregroundStyle(Palette.accent)
                    VStack(alignment: .leading, spacing: 2) {
                        Text(preset.name)
                            .font(.system(size: 14, weight: .semibold))
                        Text("\(preset.settings.mode.title) · \(LookLibrary.look(id: preset.settings.lookID, imported: settings.importedLooks).name)")
                            .font(.system(size: 11))
                            .foregroundStyle(.white.opacity(0.55))
                    }
                    Spacer()
                    Button("Apply") {
                        settings.apply(preset)
                        Haptics.success()
                        engine.showToast("Preset \(preset.name) applied", symbol: "checkmark.circle")
                    }
                    .font(.system(size: 12, weight: .bold))
                    .buttonStyle(.bordered)
                    if !preset.builtIn {
                        Button {
                            if let index = settings.presets.firstIndex(where: { $0.id == preset.id }) {
                                settings.deletePresets(at: IndexSet(integer: index))
                            }
                        } label: {
                            Image(systemName: "trash")
                                .foregroundStyle(.red)
                        }
                        .buttonStyle(.plain)
                    }
                }
                .padding(10)
                .background(RoundedRectangle(cornerRadius: 12).fill(Color.white.opacity(0.06)))
            }
        }
        .tint(Palette.accent)
    }

    var deviceSection: some View {
        let caps = engine.capabilities
        return VStack(alignment: .leading, spacing: 8) {
            SectionHeader(title: "This camera")
            infoRow("Active device", caps.deviceName)
            infoRow("Lenses", engine.lenses.map { "\($0.name) \(Fmt.zoom($0.isVirtual ? 1 : $0.displayMultiplier))" }.joined(separator: ", "))
            infoRow("Photo sizes", caps.photoDimensions.map { "\($0.width)×\($0.height)" }.joined(separator: ", "))
            infoRow("ISO range", "\(Int(caps.isoRange.lowerBound)) – \(Int(caps.isoRange.upperBound))")
            infoRow("Shutter range", "\(Fmt.shutter(caps.shutterRange.lowerBound)) – \(Fmt.shutter(caps.shutterRange.upperBound))")
            infoRow("Lens aperture", String(format: "f/%.2f", caps.lensAperture))
            infoRow("Field of view", String(format: "%.1f°", caps.fieldOfView))
            infoRow("Apple ProRAW", caps.supportsProRAW ? "Yes" : "No")
            infoRow("Bayer RAW", caps.supportsBayerRAW ? "Yes" : "No")
            infoRow("Live Photos", caps.supportsLivePhoto ? "Yes" : "No")
            infoRow("Color profiles", caps.colorProfiles.map { $0.title }.joined(separator: ", "))
            infoRow("Cinematic video", caps.supportsCinematicVideo ? "Yes" : "No")
            infoRow("Stabilization", caps.stabilizationModes.map { $0.title }.joined(separator: ", "))
            SectionHeader(title: "Video formats")
            ForEach(caps.sortedResolutions) { res in
                HStack {
                    Text(res.label)
                        .font(.system(size: 12, weight: .semibold))
                        .frame(width: 110, alignment: .leading)
                    Text((caps.resolutionFPS[res] ?? []).map { Fmt.fps($0) }.joined(separator: " · "))
                        .font(.system(size: 11, design: .monospaced))
                        .foregroundStyle(.white.opacity(0.7))
                    Spacer()
                }
            }
        }
    }

    var storageSection: some View {
        VStack(alignment: .leading, spacing: 8) {
            SectionHeader(title: "Storage")
            infoRow("Free space", Fmt.bytes(StorageInfo.freeBytes()))
            infoRow("Battery", engine.batteryLevel >= 0 ? "\(Int(engine.batteryLevel * 100))%" : "Unknown")
            infoRow("Imported LUTs", "\(settings.importedLooks.count)")
            Text("Unsaved recordings and imported LUTs live in Files › On My iPhone › Lumora.")
                .font(.system(size: 11))
                .foregroundStyle(.white.opacity(0.55))
        }
    }

    var helpSection: some View {
        VStack(alignment: .leading, spacing: 8) {
            SectionHeader(title: "Tips")
            tip("sparkles", "AI Compose analyzes the scene, guides you with a ring to a rule-of-thirds framing, suggests a zoom and picks a film look.")
            tip("hand.tap", "Tap to focus, long-press to lock AE/AF, drag up or down after tapping to change exposure, double-tap to reset.")
            tip("hand.draw", "Swipe left or right on the viewfinder to change modes, long-press the zoom bar for a precision zoom wheel.")
            tip("slider.horizontal.3", "Open Pro controls to set ISO, shutter or shutter angle, EV, Kelvin and tint, manual focus and rack focus.")
            tip("button.programmable", "Volume buttons and Camera Control fire the shutter. Camera Control also adjusts zoom, exposure and looks.")
            tip("arrow.clockwise", "Apps installed with a free Apple ID must be refreshed every 7 days in SideStore, AltStore or Sideloadly.")
        }
    }

    func tip(_ symbol: String, _ text: String) -> some View {
        HStack(alignment: .top, spacing: 10) {
            Image(systemName: symbol)
                .foregroundStyle(Palette.accent)
                .frame(width: 22)
            Text(text)
                .font(.system(size: 12))
                .foregroundStyle(.white.opacity(0.75))
        }
    }

    func infoRow(_ title: String, _ value: String) -> some View {
        HStack(alignment: .top) {
            Text(title)
                .font(.system(size: 12))
                .foregroundStyle(.white.opacity(0.55))
                .frame(width: 110, alignment: .leading)
            Text(value.isEmpty ? "—" : value)
                .font(.system(size: 12, weight: .medium))
                .foregroundStyle(.white)
            Spacer()
        }
    }
}
