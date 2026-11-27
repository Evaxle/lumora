import SwiftUI

struct GridOverlay: View {
    let style: GridStyle

    var body: some View {
        Canvas { context, size in
            let w = size.width
            let h = size.height
            var path = Path()
            func vertical(_ x: CGFloat) {
                path.move(to: CGPoint(x: x, y: 0))
                path.addLine(to: CGPoint(x: x, y: h))
            }
            func horizontal(_ y: CGFloat) {
                path.move(to: CGPoint(x: 0, y: y))
                path.addLine(to: CGPoint(x: w, y: y))
            }
            switch style {
            case .off:
                break
            case .thirds:
                vertical(w / 3)
                vertical(w * 2 / 3)
                horizontal(h / 3)
                horizontal(h * 2 / 3)
            case .golden:
                vertical(w * 0.382)
                vertical(w * 0.618)
                horizontal(h * 0.382)
                horizontal(h * 0.618)
            case .quarters:
                for i in 1..<4 {
                    vertical(w * CGFloat(i) / 4)
                    horizontal(h * CGFloat(i) / 4)
                }
            case .diagonal:
                path.move(to: .zero)
                path.addLine(to: CGPoint(x: w, y: h))
                path.move(to: CGPoint(x: w, y: 0))
                path.addLine(to: CGPoint(x: 0, y: h))
                let side = min(w, h)
                path.move(to: .zero)
                path.addLine(to: CGPoint(x: side, y: side))
                path.move(to: CGPoint(x: w, y: h))
                path.addLine(to: CGPoint(x: w - side, y: h - side))
            case .center:
                let arm = min(w, h) * 0.06
                path.move(to: CGPoint(x: w / 2 - arm, y: h / 2))
                path.addLine(to: CGPoint(x: w / 2 + arm, y: h / 2))
                path.move(to: CGPoint(x: w / 2, y: h / 2 - arm))
                path.addLine(to: CGPoint(x: w / 2, y: h / 2 + arm))
                horizontal(h / 2)
                vertical(w / 2)
            case .rabatment:
                if h > w {
                    horizontal(w)
                    horizontal(h - w)
                } else {
                    vertical(h)
                    vertical(w - h)
                }
            case .spiral:
                var rect = CGRect(x: 0, y: 0, width: w, height: h)
                let phi: CGFloat = 0.618
                for step in 0..<8 {
                    let direction = step % 4
                    var square: CGRect
                    var center: CGPoint
                    var start: Angle
                    switch direction {
                    case 0:
                        let side = rect.height * phi
                        square = CGRect(x: rect.minX, y: rect.maxY - side, width: rect.width, height: side)
                        center = CGPoint(x: square.maxX, y: square.minY)
                        start = .degrees(90)
                        rect = CGRect(x: rect.minX, y: rect.minY, width: rect.width, height: rect.height - side)
                    case 1:
                        let side = rect.width * phi
                        square = CGRect(x: rect.minX, y: rect.minY, width: side, height: rect.height)
                        center = CGPoint(x: square.maxX, y: square.maxY)
                        start = .degrees(180)
                        rect = CGRect(x: rect.minX + side, y: rect.minY, width: rect.width - side, height: rect.height)
                    case 2:
                        let side = rect.height * phi
                        square = CGRect(x: rect.minX, y: rect.minY, width: rect.width, height: side)
                        center = CGPoint(x: square.minX, y: square.maxY)
                        start = .degrees(270)
                        rect = CGRect(x: rect.minX, y: rect.minY + side, width: rect.width, height: rect.height - side)
                    default:
                        let side = rect.width * phi
                        square = CGRect(x: rect.maxX - side, y: rect.minY, width: side, height: rect.height)
                        center = CGPoint(x: square.minX, y: square.minY)
                        start = .degrees(0)
                        rect = CGRect(x: rect.minX, y: rect.minY, width: rect.width - side, height: rect.height)
                    }
                    let radiusX = square.width
                    let radiusY = square.height
                    var arc = Path()
                    let steps = 16
                    for i in 0...steps {
                        let t = start.radians + Double(i) / Double(steps) * Double.pi / 2
                        let point = CGPoint(x: center.x + radiusX * CGFloat(cos(t)), y: center.y + radiusY * CGFloat(sin(t)))
                        if i == 0 {
                            arc.move(to: point)
                        } else {
                            arc.addLine(to: point)
                        }
                    }
                    path.addPath(arc)
                    path.addRect(square)
                }
            }
            context.stroke(path, with: .color(.white.opacity(0.42)), lineWidth: 0.7)
        }
        .allowsHitTesting(false)
    }
}

struct AspectMaskOverlay: View {
    let aspect: AspectRatioChoice
    let landscape: Bool
    var opacity: Double = 0.55

    var body: some View {
        GeometryReader { geo in
            let rect = maskRect(in: geo.size)
            Path { path in
                path.addRect(CGRect(origin: .zero, size: geo.size))
                path.addRect(rect)
            }
            .fill(Color.black.opacity(opacity), style: FillStyle(eoFill: true))
            Rectangle()
                .stroke(Color.white.opacity(0.5), lineWidth: 0.8)
                .frame(width: rect.width, height: rect.height)
                .position(x: rect.midX, y: rect.midY)
        }
        .allowsHitTesting(false)
    }

    func maskRect(in size: CGSize) -> CGRect {
        let ratio = CGFloat(aspect.ratio)
        var width = size.width
        var height = size.height
        if landscape {
            height = min(size.height, size.width / ratio)
            width = height * ratio
            if width > size.width {
                width = size.width
                height = width / ratio
            }
        } else {
            height = min(size.height, size.width * ratio)
            width = height / ratio
            if width > size.width {
                width = size.width
                height = width * ratio
            }
        }
        return CGRect(x: (size.width - width) / 2, y: (size.height - height) / 2, width: width, height: height)
    }
}

struct LevelOverlay: View {
    @ObservedObject var motion: MotionMonitor

    var body: some View {
        let deviation = motion.levelDeviation
        let level = motion.isLevel
        let visible = abs(motion.pitch) < 60
        GeometryReader { geo in
            ZStack {
                if visible {
                    Capsule()
                        .fill(level ? Palette.accent : Color.white.opacity(0.8))
                        .frame(width: geo.size.width * 0.28, height: 1.6)
                        .rotationEffect(.degrees(level ? 0 : -deviation))
                    HStack(spacing: geo.size.width * 0.3) {
                        Capsule().fill(Color.white.opacity(0.6)).frame(width: 18, height: 1.6)
                        Capsule().fill(Color.white.opacity(0.6)).frame(width: 18, height: 1.6)
                    }
                    .rotationEffect(.degrees(motion.isLandscape ? 90 : 0))
                    if !level && abs(deviation) < 20 {
                        Text(String(format: "%.1f°", deviation))
                            .font(.system(size: 10, weight: .semibold, design: .monospaced))
                            .foregroundStyle(.white.opacity(0.8))
                            .offset(y: 16)
                    }
                }
            }
            .frame(width: geo.size.width, height: geo.size.height)
        }
        .allowsHitTesting(false)
        .animation(.easeOut(duration: 0.12), value: deviation)
    }
}

struct FocusReticle: View {
    let point: CGPoint
    let locked: Bool
    let bias: Float
    @State var appear = false

    var body: some View {
        ZStack {
            RoundedRectangle(cornerRadius: 4)
                .stroke(locked ? Palette.accent : Color.yellow, lineWidth: 1.3)
                .frame(width: 74, height: 74)
            HStack(spacing: 4) {
                Image(systemName: "sun.max.fill")
                    .font(.system(size: 12))
                    .foregroundStyle(Color.yellow)
                if abs(bias) > 0.05 {
                    Text(Fmt.ev(bias))
                        .font(.system(size: 10, weight: .semibold, design: .monospaced))
                        .foregroundStyle(Color.yellow)
                }
            }
            .offset(x: 56)
            if locked {
                Text("AE/AF LOCK")
                    .font(.system(size: 10, weight: .bold))
                    .foregroundStyle(.black)
                    .padding(.horizontal, 6)
                    .padding(.vertical, 2)
                    .background(Capsule().fill(Palette.accent))
                    .offset(y: -52)
            }
        }
        .scaleEffect(appear ? 1 : 1.35)
        .opacity(appear ? 1 : 0)
        .position(point)
        .onAppear {
            withAnimation(.spring(response: 0.25, dampingFraction: 0.7)) {
                appear = true
            }
        }
        .allowsHitTesting(false)
    }
}

struct ScopeOverlay: View {
    let kind: ScopeKind
    let data: ScopeData

    var body: some View {
        Canvas { context, size in
            let w = size.width
            let h = size.height
            context.fill(Path(roundedRect: CGRect(origin: .zero, size: size), cornerRadius: 8), with: .color(.black.opacity(0.45)))
            switch kind {
            case .off:
                break
            case .luma:
                drawHistogram(context: context, values: data.luma, color: .white, size: size)
            case .rgb:
                drawHistogram(context: context, values: data.red, color: .red, size: size)
                drawHistogram(context: context, values: data.green, color: .green, size: size)
                drawHistogram(context: context, values: data.blue, color: .blue, size: size)
            case .waveform, .parade:
                let columns = data.columns
                let rows = data.rows
                let cellW = w / CGFloat(columns)
                let cellH = h / CGFloat(rows)
                for row in 0..<rows {
                    for column in 0..<columns {
                        let index = row * columns + column
                        if kind == .waveform {
                            guard index < data.waveform.count else { continue }
                            let value = data.waveform[index]
                            if value > 0.02 {
                                let rect = CGRect(x: CGFloat(column) * cellW, y: h - CGFloat(row + 1) * cellH, width: cellW, height: cellH)
                                context.fill(Path(rect), with: .color(Color(red: 0.6, green: 1.0, blue: 0.6).opacity(Double(value))))
                            }
                        } else {
                            guard index < data.paradeR.count else { continue }
                            let r = data.paradeR[index]
                            let g = data.paradeG[index]
                            let b = data.paradeB[index]
                            let rect = CGRect(x: CGFloat(column) * cellW, y: h - CGFloat(row + 1) * cellH, width: cellW, height: cellH)
                            if r > 0.02 { context.fill(Path(rect), with: .color(Color.red.opacity(Double(r)))) }
                            if g > 0.02 { context.fill(Path(rect), with: .color(Color.green.opacity(Double(g)))) }
                            if b > 0.02 { context.fill(Path(rect), with: .color(Color.blue.opacity(Double(b)))) }
                        }
                    }
                }
                var guides = Path()
                for level in [0.1, 0.5, 0.9] {
                    let y = h * CGFloat(1 - level)
                    guides.move(to: CGPoint(x: 0, y: y))
                    guides.addLine(to: CGPoint(x: w, y: y))
                }
                context.stroke(guides, with: .color(.white.opacity(0.15)), lineWidth: 0.5)
            case .vectorscope:
                let n = data.vectorSize
                let side = min(w, h)
                let originX = (w - side) / 2
                let originY = (h - side) / 2
                let cell = side / CGFloat(n)
                context.stroke(Path(ellipseIn: CGRect(x: originX, y: originY, width: side, height: side)), with: .color(.white.opacity(0.25)), lineWidth: 0.6)
                var skin = Path()
                skin.move(to: CGPoint(x: w / 2, y: h / 2))
                let angle = -123.0 * Double.pi / 180
                skin.addLine(to: CGPoint(x: w / 2 + side / 2 * CGFloat(cos(angle)), y: h / 2 + side / 2 * CGFloat(sin(angle))))
                context.stroke(skin, with: .color(.orange.opacity(0.5)), lineWidth: 0.6)
                for y in 0..<n {
                    for x in 0..<n {
                        let index = y * n + x
                        guard index < data.vector.count else { continue }
                        let value = data.vector[index]
                        if value > 0.03 {
                            let rect = CGRect(x: originX + CGFloat(x) * cell, y: originY + CGFloat(y) * cell, width: cell, height: cell)
                            context.fill(Path(rect), with: .color(Color(red: 0.7, green: 1.0, blue: 0.7).opacity(Double(value))))
                        }
                    }
                }
            }
            if data.highlightClip > 0.01 {
                context.fill(Path(CGRect(x: w - 5, y: 2, width: 3, height: h * 0.25)), with: .color(.red))
            }
            if data.shadowClip > 0.05 {
                context.fill(Path(CGRect(x: 2, y: h * 0.75, width: 3, height: h * 0.25 - 2)), with: .color(.blue))
            }
        }
        .allowsHitTesting(false)
    }

    func drawHistogram(context: GraphicsContext, values: [Float], color: Color, size: CGSize) {
        guard !values.isEmpty else { return }
        var path = Path()
        let step = size.width / CGFloat(values.count - 1)
        path.move(to: CGPoint(x: 0, y: size.height))
        for (i, value) in values.enumerated() {
            path.addLine(to: CGPoint(x: CGFloat(i) * step, y: size.height - CGFloat(value) * size.height * 0.92))
        }
        path.addLine(to: CGPoint(x: size.width, y: size.height))
        path.closeSubpath()
        context.fill(path, with: .color(color.opacity(0.45)))
    }
}

struct AudioMeterOverlay: View {
    let levels: [Float]

    var body: some View {
        HStack(alignment: .bottom, spacing: 3) {
            ForEach(Array(levels.prefix(2).enumerated()), id: \.offset) { _, level in
                GeometryReader { geo in
                    let normalized = CGFloat(min(max((level + 60) / 60, 0), 1))
                    ZStack(alignment: .bottom) {
                        Capsule().fill(Color.white.opacity(0.15))
                        Capsule()
                            .fill(LinearGradient(colors: [.green, .yellow, .red], startPoint: .bottom, endPoint: .top))
                            .frame(height: geo.size.height * normalized)
                    }
                }
                .frame(width: 4)
            }
        }
        .frame(height: 90)
        .padding(5)
        .background(Capsule().fill(Color.black.opacity(0.35)))
        .allowsHitTesting(false)
    }
}

struct CountdownOverlay: View {
    let value: Int

    var body: some View {
        Text("\(value)")
            .font(.system(size: 120, weight: .thin, design: .rounded))
            .foregroundStyle(.white)
            .shadow(radius: 10)
            .contentTransition(.numericText())
            .animation(.spring, value: value)
            .allowsHitTesting(false)
    }
}

struct RecordingBadge: View {
    let time: TimeInterval
    let paused: Bool
    let frames: String

    var body: some View {
        HStack(spacing: 6) {
            Circle()
                .fill(Palette.record)
                .frame(width: 8, height: 8)
                .opacity(paused ? 0.4 : 1)
            Text(Fmt.duration(time))
                .font(.system(size: 14, weight: .semibold, design: .monospaced))
            if paused {
                Text("PAUSED")
                    .font(.system(size: 11, weight: .bold))
            }
            Text(frames)
                .font(.system(size: 10, weight: .semibold))
                .foregroundStyle(.white.opacity(0.6))
        }
        .foregroundStyle(.white)
        .padding(.horizontal, 12)
        .padding(.vertical, 5)
        .background(Capsule().fill(Palette.record.opacity(0.85)))
    }
}
