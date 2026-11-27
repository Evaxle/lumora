import AVFoundation
import SwiftUI

struct RulerDial: View {
    let count: Int
    let index: Int
    let majorEvery: Int
    let label: (Int) -> String
    let onChange: (Int) -> Void
    var spacing: CGFloat = 13
    var tint: Color = Palette.accent

    @State var dragStart: Int? = nil

    var body: some View {
        GeometryReader { geo in
            let width = geo.size.width
            let center = width / 2
            ZStack {
                Canvas { context, size in
                    let visible = Int(width / spacing) / 2 + 2
                    let lower = max(index - visible, 0)
                    let upper = min(index + visible, count - 1)
                    guard lower <= upper else { return }
                    for i in lower...upper {
                        let x = center + CGFloat(i - index) * spacing
                        let major = i % max(majorEvery, 1) == 0
                        let height: CGFloat = major ? 16 : 8
                        var tick = Path()
                        tick.move(to: CGPoint(x: x, y: size.height - 4))
                        tick.addLine(to: CGPoint(x: x, y: size.height - 4 - height))
                        let distance = abs(CGFloat(i - index)) * spacing / max(center, 1)
                        context.stroke(tick, with: .color(.white.opacity(Double(max(0.15, 0.9 - distance)))), lineWidth: major ? 1.4 : 1)
                        if major && i != index {
                            let text = Text(label(i)).font(.system(size: 9, weight: .medium, design: .monospaced)).foregroundColor(.white.opacity(Double(max(0.2, 0.8 - distance))))
                            context.draw(text, at: CGPoint(x: x, y: size.height - 30))
                        }
                    }
                }
                VStack(spacing: 2) {
                    Text(label(index))
                        .font(.system(size: 15, weight: .bold, design: .monospaced))
                        .foregroundStyle(tint)
                    Spacer()
                    Rectangle()
                        .fill(tint)
                        .frame(width: 2, height: 24)
                }
                .padding(.bottom, 2)
            }
            .contentShape(Rectangle())
            .gesture(
                DragGesture(minimumDistance: 0)
                    .onChanged { value in
                        if dragStart == nil {
                            dragStart = index
                        }
                        let delta = Int((-value.translation.width / spacing).rounded())
                        let target = min(max((dragStart ?? index) + delta, 0), count - 1)
                        if target != index {
                            onChange(target)
                            Haptics.click()
                        }
                    }
                    .onEnded { _ in
                        dragStart = nil
                    }
            )
        }
        .frame(height: 64)
    }
}

enum ProParameter: String, CaseIterable, Identifiable {
    case program
    case iso
    case shutter
    case ev
    case wb
    case focus
    case aperture

    var id: String { rawValue }
}

struct ProControlsPanel: View {
    @EnvironmentObject var engine: CameraEngine
    @EnvironmentObject var settings: SettingsStore
    @State var selected: ProParameter = .ev
    @State var showAngle = false
    @State var rackDuration: Double = 2

    var isoValues: [Float] {
        let range = engine.capabilities.isoRange
        var values = Fmt.isoStops.filter { $0 >= range.lowerBound && $0 <= range.upperBound }
        if values.first.map({ $0 > range.lowerBound + 0.5 }) ?? true {
            values.insert(range.lowerBound.rounded(), at: 0)
        }
        if values.last.map({ $0 < range.upperBound - 0.5 }) ?? true {
            values.append(range.upperBound.rounded())
        }
        return values
    }

    var shutterValues: [Double] {
        let range = engine.capabilities.shutterRange
        var upper = range.upperBound
        if settings.value.mode.isVideo {
            upper = min(upper, 1 / max(engine.activeFPS, 1))
        }
        if showAngle && settings.value.mode.isVideo {
            let fps = max(engine.activeFPS, 1)
            let angles: [Double] = [11.25, 22.5, 45, 90, 120, 144, 172.8, 180, 216, 270, 324, 360]
            return angles.map { $0 / 360 / fps }.filter { $0 >= range.lowerBound && $0 <= upper + 1e-9 }
        }
        var values = Fmt.shutterStops.filter { $0 >= range.lowerBound && $0 <= upper + 1e-9 }
        if values.isEmpty {
            values = [range.lowerBound, upper]
        }
        return values
    }

    var biasValues: [Float] {
        let range = engine.capabilities.biasRange
        let lower = max(range.lowerBound, -6)
        let upper = min(range.upperBound, 6)
        var values: [Float] = []
        var v = (lower * 3).rounded(.up) / 3
        while v <= upper + 0.001 {
            values.append((v * 100).rounded() / 100)
            v += 1.0 / 3.0
        }
        return values.isEmpty ? [0] : values
    }

    func nearestIndex<T: BinaryFloatingPoint>(_ values: [T], _ target: T) -> Int {
        guard !values.isEmpty else { return 0 }
        var best = 0
        var bestDistance = T.greatestFiniteMagnitude
        for (i, v) in values.enumerated() {
            let d = abs(v - target)
            if d < bestDistance {
                bestDistance = d
                best = i
            }
        }
        return best
    }

    var body: some View {
        VStack(spacing: 8) {
            readouts
            dial
                .padding(.horizontal, 6)
        }
        .padding(.vertical, 10)
        .padding(.horizontal, 8)
        .glassCard(radius: 20)
    }

    var readouts: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 6) {
                readout(.program, title: "MODE", value: engine.program.title, highlighted: engine.program != .auto)
                readout(.iso, title: "ISO", value: Fmt.iso(engine.iso), highlighted: engine.program == .manual || engine.program == .isoPriority)
                readout(.shutter, title: showAngle && settings.value.mode.isVideo ? "ANGLE" : "SHUTTER", value: showAngle && settings.value.mode.isVideo ? Fmt.shutterAngle(engine.exposureSeconds, fps: engine.activeFPS) : Fmt.shutter(engine.exposureSeconds), highlighted: engine.program == .manual || engine.program == .shutterPriority || settings.value.autoMotion)
                readout(.ev, title: engine.program == .manual ? "METER" : "EV", value: engine.program == .manual ? Fmt.ev(engine.exposureOffset) : Fmt.ev(engine.exposureBias), highlighted: abs(engine.exposureBias) > 0.05)
                readout(.wb, title: "WB", value: engine.whiteBalance == .auto ? Fmt.kelvin(engine.temperature) : Fmt.kelvin(engine.customKelvin), highlighted: engine.whiteBalance != .auto)
                readout(.focus, title: "FOCUS", value: engine.manualFocusEnabled ? String(format: "%.2f", engine.manualFocusValue) : "AF", highlighted: engine.manualFocusEnabled)
                if engine.cinematicActive {
                    readout(.aperture, title: "f/", value: String(format: "%.1f", engine.simulatedAperture), highlighted: true)
                }
            }
            .padding(.horizontal, 4)
        }
    }

    func readout(_ parameter: ProParameter, title: String, value: String, highlighted: Bool) -> some View {
        Button {
            withAnimation(.easeInOut(duration: 0.15)) {
                selected = parameter
            }
            Haptics.click()
        } label: {
            ValueChip(title: title, value: value, highlighted: highlighted)
                .padding(.vertical, 5)
                .padding(.horizontal, 6)
                .background(RoundedRectangle(cornerRadius: 10).fill(selected == parameter ? Color.white.opacity(0.16) : Color.clear))
        }
        .buttonStyle(.plain)
    }

    @ViewBuilder
    var dial: some View {
        switch selected {
        case .program:
            HStack(spacing: 8) {
                ForEach(ExposureProgram.allCases) { program in
                    Button {
                        engine.setProgram(program)
                    } label: {
                        VStack(spacing: 2) {
                            Text(program.title)
                                .font(.system(size: 17, weight: .bold))
                            Text(program.longTitle)
                                .font(.system(size: 9, weight: .medium))
                                .lineLimit(1)
                        }
                        .foregroundStyle(engine.program == program ? Color.black : Color.white)
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 8)
                        .background(RoundedRectangle(cornerRadius: 12).fill(engine.program == program ? Palette.accent : Color.white.opacity(0.08)))
                    }
                    .buttonStyle(.plain)
                }
            }
            .frame(height: 64)
        case .iso:
            let values = isoValues
            let current = engine.program == .manual || engine.program == .isoPriority ? engine.manualISO : engine.iso
            HStack(spacing: 6) {
                autoButton(active: engine.program == .auto || engine.program == .shutterPriority) {
                    if engine.program == .manual {
                        engine.setProgram(.shutterPriority)
                    } else if engine.program == .isoPriority {
                        engine.setProgram(.auto)
                    }
                }
                RulerDial(count: values.count, index: nearestIndex(values, current), majorEvery: 3, label: { Fmt.iso(values[$0]) }) { index in
                    if engine.program == .auto {
                        engine.program = .isoPriority
                    } else if engine.program == .shutterPriority {
                        engine.manualShutter = engine.exposureSeconds
                        engine.program = .manual
                    }
                    engine.setManualISO(values[index])
                }
            }
        case .shutter:
            let values = shutterValues
            let current = engine.program == .manual || engine.program == .shutterPriority ? engine.manualShutter : engine.exposureSeconds
            let fps = engine.activeFPS
            VStack(spacing: 4) {
                HStack(spacing: 6) {
                    autoButton(active: engine.program == .auto || engine.program == .isoPriority) {
                        if engine.program == .manual {
                            engine.setProgram(.isoPriority)
                        } else if engine.program == .shutterPriority {
                            engine.setProgram(.auto)
                        }
                    }
                    RulerDial(count: values.count, index: nearestIndex(values, current), majorEvery: 3, label: { index in
                        showAngle && settings.value.mode.isVideo ? Fmt.shutterAngle(values[index], fps: fps) : Fmt.shutter(values[index])
                    }) { index in
                        if engine.program == .auto {
                            engine.program = .shutterPriority
                        } else if engine.program == .isoPriority {
                            engine.manualISO = engine.iso
                            engine.program = .manual
                        }
                        engine.setManualShutter(values[index])
                    }
                }
                if settings.value.mode.isVideo {
                    HStack {
                        Toggle("Shutter angle", isOn: $showAngle)
                            .toggleStyle(.button)
                            .font(.system(size: 11, weight: .semibold))
                        Toggle("AutoMotion 180°", isOn: Binding(get: { settings.value.autoMotion }, set: { newValue in
                            settings.update { $0.autoMotion = newValue }
                            engine.applyControlState()
                        }))
                        .toggleStyle(.button)
                        .font(.system(size: 11, weight: .semibold))
                        if let nd = engine.ndSuggestion {
                            Text(nd)
                                .font(.system(size: 11, weight: .bold))
                                .foregroundStyle(Palette.accent)
                        }
                    }
                    .tint(Palette.accent)
                }
            }
        case .ev:
            let values = biasValues
            HStack(spacing: 6) {
                Button {
                    engine.setBias(0)
                    Haptics.click()
                } label: {
                    Text("0")
                        .font(.system(size: 13, weight: .bold))
                        .frame(width: 34, height: 34)
                        .background(Circle().fill(Color.white.opacity(0.12)))
                        .foregroundStyle(.white)
                }
                .buttonStyle(.plain)
                RulerDial(count: values.count, index: nearestIndex(values, engine.exposureBias), majorEvery: 3, label: { Fmt.ev(values[$0]) }) { index in
                    engine.setBias(values[index])
                }
                lockButton(title: "AE-L", active: engine.aeLocked) {
                    engine.toggleAELock()
                }
            }
        case .wb:
            VStack(spacing: 6) {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 6) {
                        ForEach(WhiteBalancePreset.allCases) { preset in
                            Button {
                                engine.setWhiteBalance(preset)
                            } label: {
                                HStack(spacing: 4) {
                                    Image(systemName: preset.symbol)
                                    Text(preset.title)
                                }
                                .font(.system(size: 11, weight: .semibold))
                                .foregroundStyle(engine.whiteBalance == preset ? Color.black : Color.white)
                                .padding(.horizontal, 9)
                                .padding(.vertical, 6)
                                .background(Capsule().fill(engine.whiteBalance == preset ? Palette.accent : Color.white.opacity(0.1)))
                            }
                            .buttonStyle(.plain)
                        }
                        Button {
                            engine.grayCardWhiteBalance()
                        } label: {
                            Label("Gray card", systemImage: "eyedropper")
                                .font(.system(size: 11, weight: .semibold))
                                .foregroundStyle(.white)
                                .padding(.horizontal, 9)
                                .padding(.vertical, 6)
                                .background(Capsule().fill(Color.white.opacity(0.1)))
                        }
                        .buttonStyle(.plain)
                    }
                }
                if engine.whiteBalance == .custom {
                    let kelvins = Array(stride(from: Float(2000), through: Float(10000), by: 100))
                    RulerDial(count: kelvins.count, index: nearestIndex(kelvins, engine.customKelvin), majorEvery: 10, label: { Fmt.kelvin(kelvins[$0]) }) { index in
                        engine.setKelvin(kelvins[index], tint: engine.customTint)
                    }
                    let tints = Array(stride(from: Float(-150), through: Float(150), by: 5))
                    RulerDial(count: tints.count, index: nearestIndex(tints, engine.customTint), majorEvery: 10, label: { String(format: "%+.0f", tints[$0]) }, onChange: { index in
                        engine.setKelvin(engine.customKelvin, tint: tints[index])
                    }, tint: Color(red: 0.6, green: 1, blue: 0.7))
                }
            }
        case .focus:
            let steps = Array(stride(from: Float(0), through: Float(1), by: 0.01))
            VStack(spacing: 6) {
                HStack(spacing: 6) {
                    autoButton(active: !engine.manualFocusEnabled) {
                        engine.setManualFocus(enabled: false, value: engine.lensPosition)
                    }
                    RulerDial(count: steps.count, index: nearestIndex(steps, engine.manualFocusEnabled ? engine.manualFocusValue : engine.lensPosition), majorEvery: 10, label: { index in
                        index == 0 ? "MACRO" : (index == steps.count - 1 ? "∞" : String(format: "%.2f", steps[index]))
                    }) { index in
                        engine.setManualFocus(enabled: true, value: steps[index])
                    }
                    lockButton(title: "AF-L", active: engine.afLocked) {
                        engine.toggleAFLock()
                    }
                }
                HStack(spacing: 8) {
                    rackButton(title: engine.rackA.map { String(format: "A %.2f", $0) } ?? "Set A") {
                        engine.markRackPoint(isA: true)
                    }
                    rackButton(title: engine.rackB.map { String(format: "B %.2f", $0) } ?? "Set B") {
                        engine.markRackPoint(isA: false)
                    }
                    Menu {
                        ForEach([0.5, 1.0, 2.0, 3.0, 5.0, 8.0], id: \.self) { value in
                            Button("\(String(format: "%.1f", value)) s") {
                                rackDuration = value
                            }
                        }
                    } label: {
                        Text(String(format: "%.1fs", rackDuration))
                            .font(.system(size: 11, weight: .semibold))
                            .foregroundStyle(.white)
                            .padding(.horizontal, 10)
                            .padding(.vertical, 6)
                            .background(Capsule().fill(Color.white.opacity(0.1)))
                    }
                    Button {
                        engine.runRackFocus(duration: rackDuration)
                    } label: {
                        Label("Rack", systemImage: "arrow.left.and.right.circle")
                            .font(.system(size: 11, weight: .bold))
                            .foregroundStyle(.black)
                            .padding(.horizontal, 10)
                            .padding(.vertical, 6)
                            .background(Capsule().fill(Palette.accent))
                    }
                    .buttonStyle(.plain)
                }
            }
        case .aperture:
            if let range = engine.apertureRange {
                let values = Array(stride(from: range.lowerBound, through: range.upperBound, by: 0.1))
                RulerDial(count: values.count, index: nearestIndex(values, engine.simulatedAperture), majorEvery: 5, label: { String(format: "f/%.1f", values[$0]) }) { index in
                    settings.update { $0.simulatedAperture = values[index] }
                }
            } else {
                Text("Cinematic depth is unavailable on this format")
                    .font(.system(size: 12))
                    .foregroundStyle(.white.opacity(0.7))
                    .frame(height: 64)
            }
        }
    }

    func autoButton(active: Bool, action: @escaping () -> Void) -> some View {
        Button {
            action()
            Haptics.click()
        } label: {
            Text("A")
                .font(.system(size: 14, weight: .heavy))
                .frame(width: 34, height: 34)
                .background(Circle().fill(active ? Palette.accent : Color.white.opacity(0.12)))
                .foregroundStyle(active ? Color.black : Color.white)
        }
        .buttonStyle(.plain)
    }

    func lockButton(title: String, active: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Text(title)
                .font(.system(size: 10, weight: .heavy))
                .frame(width: 40, height: 34)
                .background(RoundedRectangle(cornerRadius: 9).fill(active ? Palette.accent : Color.white.opacity(0.12)))
                .foregroundStyle(active ? Color.black : Color.white)
        }
        .buttonStyle(.plain)
    }

    func rackButton(title: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Text(title)
                .font(.system(size: 11, weight: .semibold, design: .monospaced))
                .foregroundStyle(.white)
                .padding(.horizontal, 10)
                .padding(.vertical, 6)
                .background(Capsule().fill(Color.white.opacity(0.1)))
        }
        .buttonStyle(.plain)
    }
}
