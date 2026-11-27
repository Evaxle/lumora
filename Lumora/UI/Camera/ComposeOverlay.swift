import SwiftUI

struct AnalyzingParticles: View {
    var body: some View {
        TimelineView(.animation) { timeline in
            Canvas { context, size in
                let t = timeline.date.timeIntervalSinceReferenceDate
                let columns = 13
                let rows = 22
                let dx = size.width / CGFloat(columns)
                let dy = size.height / CGFloat(rows)
                for row in 0..<rows {
                    for column in 0..<columns {
                        let seed = Double(row * 31 + column * 17)
                        let jitterX = CGFloat(sin(seed * 1.7) * 0.35) * dx
                        let jitterY = CGFloat(cos(seed * 2.3) * 0.35) * dy
                        let wave = sin(t * 2.2 + seed * 0.37 + Double(row) * 0.25)
                        let alpha = max(0, wave) * 0.9
                        guard alpha > 0.05 else { continue }
                        let x = (CGFloat(column) + 0.5) * dx + jitterX
                        let y = (CGFloat(row) + 0.5) * dy + jitterY
                        let radius: CGFloat = 1.4 + CGFloat(alpha) * 1.4
                        let mix = Double(column) / Double(columns)
                        let color = Color(red: 0.55 + 0.45 * mix, green: 0.85 - 0.25 * mix, blue: 1.0 - 0.15 * mix)
                        context.fill(Path(ellipseIn: CGRect(x: x - radius, y: y - radius, width: radius * 2, height: radius * 2)), with: .color(color.opacity(alpha)))
                    }
                }
            }
        }
        .allowsHitTesting(false)
    }
}

struct ComposeBanner: View {
    let title: String
    var subtitle: String? = nil

    var body: some View {
        VStack(spacing: 2) {
            Text(title)
                .font(.system(size: 15, weight: .semibold))
                .foregroundStyle(.white)
            if let subtitle {
                Text(subtitle)
                    .font(.system(size: 15, weight: .semibold))
                    .foregroundStyle(Color(red: 1.0, green: 0.85, blue: 0.4))
            }
        }
        .padding(.horizontal, 18)
        .padding(.vertical, 9)
        .background(RoundedRectangle(cornerRadius: 16, style: .continuous).fill(Color.black.opacity(0.55)))
        .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).stroke(Palette.aiLinear.opacity(0.7), lineWidth: 1))
    }
}

struct AimGuide: View {
    let ring: CGPoint
    let center: CGPoint
    @State var pulse = false

    var body: some View {
        ZStack {
            Path { path in
                path.move(to: center)
                path.addLine(to: ring)
            }
            .stroke(Color.white.opacity(0.9), style: StrokeStyle(lineWidth: 1.6, lineCap: .round, dash: [2, 5]))
            Circle()
                .stroke(Palette.ai, lineWidth: 3)
                .frame(width: 26, height: 26)
                .scaleEffect(pulse ? 1.15 : 0.95)
                .position(ring)
            ZStack {
                Circle()
                    .stroke(Color.white, lineWidth: 1.5)
                    .frame(width: 14, height: 14)
                Rectangle().fill(Color.white).frame(width: 26, height: 1.5)
                Rectangle().fill(Color.white).frame(width: 1.5, height: 26)
            }
            .position(center)
        }
        .onAppear {
            withAnimation(.easeInOut(duration: 0.8).repeatForever(autoreverses: true)) {
                pulse = true
            }
        }
        .allowsHitTesting(false)
    }
}

struct FramingGuide: View {
    let fraction: CGFloat
    let size: CGSize
    @State var glow = false

    var body: some View {
        let width = size.width * fraction
        let height = size.height * fraction
        ZStack {
            Path { path in
                path.addRect(CGRect(origin: .zero, size: size))
                path.addRoundedRect(in: CGRect(x: (size.width - width) / 2, y: (size.height - height) / 2, width: width, height: height), cornerSize: CGSize(width: 18, height: 18))
            }
            .fill(Color.black.opacity(0.4), style: FillStyle(eoFill: true))
            RoundedRectangle(cornerRadius: 18, style: .continuous)
                .stroke(Palette.ai, lineWidth: 3)
                .frame(width: width, height: height)
                .shadow(color: Color(red: 0.5, green: 0.8, blue: 1.0).opacity(glow ? 0.9 : 0.3), radius: glow ? 12 : 4)
        }
        .animation(.spring(response: 0.35, dampingFraction: 0.85), value: fraction)
        .onAppear {
            withAnimation(.easeInOut(duration: 1.1).repeatForever(autoreverses: true)) {
                glow = true
            }
        }
        .allowsHitTesting(false)
    }
}

struct ComposeCard: View {
    @ObservedObject var compose: ComposeController
    @State var page = 0
    let timer = Timer.publish(every: 3.6, on: .main, in: .common).autoconnect()

    var body: some View {
        if let insight = compose.insight, compose.cardVisible {
            HStack(alignment: .top, spacing: 8) {
                Group {
                    if compose.showQualityTips {
                        Text(compose.qualityTips.joined(separator: "\n"))
                    } else if page == 0 {
                        Text("\(insight.headline), Recommended filter ")
                            + Text(insight.look.name).foregroundColor(Color(red: 0.45, green: 0.85, blue: 1.0)).bold()
                            + Text(", \(insight.lookReason)")
                    } else {
                        Text("\(insight.compositionRule): ").bold() + Text(insight.compositionDetail)
                    }
                }
                .font(.system(size: 14, weight: .medium))
                .foregroundStyle(.white)
                .multilineTextAlignment(.center)
                .fixedSize(horizontal: false, vertical: true)
                Button {
                    if compose.previousLookID != nil {
                        compose.undoLook()
                    } else {
                        compose.reapplyLook()
                    }
                    Haptics.click()
                } label: {
                    Image(systemName: compose.previousLookID != nil ? "arrow.uturn.backward" : "wand.and.stars")
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(.white)
                        .padding(6)
                        .background(Circle().fill(Color.white.opacity(0.15)))
                }
                .buttonStyle(.plain)
            }
            .padding(.horizontal, 14)
            .padding(.vertical, 10)
            .background(RoundedRectangle(cornerRadius: 16, style: .continuous).fill(Color(red: 0.12, green: 0.13, blue: 0.14).opacity(0.78)))
            .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).stroke(Palette.aiLinear.opacity(0.6), lineWidth: 1))
            .transition(.move(edge: .top).combined(with: .opacity))
            .onReceive(timer) { _ in
                withAnimation(.easeInOut(duration: 0.3)) {
                    page = (page + 1) % 2
                }
            }
            .onTapGesture {
                withAnimation {
                    compose.cardVisible = false
                }
            }
        }
    }
}

struct ComposeOverlay: View {
    @ObservedObject var compose: ComposeController
    let size: CGSize
    let imageAspect: CGFloat
    let currentZoom: CGFloat

    var body: some View {
        let mapper = ViewportMapper(imageAspect: imageAspect, viewSize: size)
        ZStack {
            switch compose.stage {
            case .off:
                EmptyView()
            case .analyzing:
                AnalyzingParticles()
                VStack {
                    ComposeBanner(title: "AI is analyzing", subtitle: "Please hold still")
                        .padding(.top, 14)
                    Spacer()
                }
            case .aiming:
                if let ring = compose.ringPoint {
                    AimGuide(ring: mapper.point(ring), center: CGPoint(x: size.width / 2, y: size.height / 2))
                }
                VStack {
                    ComposeBanner(title: "Aim at the colored ring")
                        .padding(.top, 14)
                    Spacer()
                    Button("Skip") {
                        compose.skipToReady()
                    }
                    .font(.system(size: 12, weight: .semibold))
                    .foregroundStyle(.white.opacity(0.8))
                    .glassCapsule(padding: 10)
                    .padding(.bottom, 64)
                }
            case .framing:
                FramingGuide(fraction: max(min(currentZoom / max(compose.targetDisplayZoom ?? currentZoom, 0.01), 1), 0.15), size: size)
                VStack {
                    ComposeBanner(title: "Zoom in to frame the subject")
                        .padding(.top, 14)
                    Spacer()
                }
            case .ready:
                if let target = compose.insight?.thirdsTarget, !compose.showQualityTips {
                    Circle()
                        .fill(Palette.ai)
                        .frame(width: 10, height: 10)
                        .shadow(color: .white.opacity(0.8), radius: 4)
                        .position(x: target.x * size.width, y: target.y * size.height)
                        .allowsHitTesting(false)
                }
                VStack {
                    ComposeCard(compose: compose)
                        .padding(.horizontal, 44)
                        .padding(.top, 10)
                    Spacer()
                }
            }
        }
        .frame(width: size.width, height: size.height)
        .animation(.easeInOut(duration: 0.25), value: compose.stage)
    }
}

struct ComposeModeToggle: View {
    @ObservedObject var compose: ComposeController

    var body: some View {
        HStack(spacing: 0) {
            segment(title: "Compose", active: !compose.showQualityTips) {
                compose.showQualityTips = false
                compose.cardVisible = true
            }
            segment(title: "Quality", active: compose.showQualityTips) {
                compose.showQualityTips = true
                compose.cardVisible = true
            }
        }
        .padding(3)
        .background(Capsule().fill(Color.black.opacity(0.45)))
    }

    func segment(title: String, active: Bool, action: @escaping () -> Void) -> some View {
        Button(action: {
            withAnimation(.easeInOut(duration: 0.2)) {
                action()
            }
            Haptics.click()
        }) {
            Text(title)
                .font(.system(size: 13, weight: .semibold))
                .foregroundStyle(active ? Color.black : Color.white.opacity(0.8))
                .padding(.horizontal, 12)
                .padding(.vertical, 5)
                .background(Capsule().fill(active ? Color.white : Color.clear))
        }
        .buttonStyle(.plain)
    }
}
