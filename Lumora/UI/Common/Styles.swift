import SwiftUI

enum Palette {
    static let accent = Color(red: 1.0, green: 0.78, blue: 0.2)
    static let record = Color(red: 1.0, green: 0.23, blue: 0.19)
    static let glass = Color.white.opacity(0.08)
    static let stroke = Color.white.opacity(0.16)
    static let ai = AngularGradient(colors: [Color(red: 0.35, green: 0.85, blue: 1.0), Color(red: 0.55, green: 0.6, blue: 1.0), Color(red: 1.0, green: 0.55, blue: 0.75), Color(red: 1.0, green: 0.8, blue: 0.6), Color(red: 0.35, green: 0.85, blue: 1.0)], center: .center)
    static let aiLinear = LinearGradient(colors: [Color(red: 0.35, green: 0.85, blue: 1.0), Color(red: 0.6, green: 0.6, blue: 1.0), Color(red: 1.0, green: 0.55, blue: 0.75)], startPoint: .topLeading, endPoint: .bottomTrailing)
}

struct GlassCapsule: ViewModifier {
    var padding: CGFloat = 10

    func body(content: Content) -> some View {
        content
            .padding(.horizontal, padding)
            .padding(.vertical, padding * 0.55)
            .background(.ultraThinMaterial, in: Capsule())
            .overlay(Capsule().stroke(Palette.stroke, lineWidth: 0.5))
    }
}

struct GlassCard: ViewModifier {
    var radius: CGFloat = 18

    func body(content: Content) -> some View {
        content
            .background(.ultraThinMaterial, in: RoundedRectangle(cornerRadius: radius, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: radius, style: .continuous).stroke(Palette.stroke, lineWidth: 0.5))
    }
}

extension View {
    func glassCapsule(padding: CGFloat = 10) -> some View {
        modifier(GlassCapsule(padding: padding))
    }

    func glassCard(radius: CGFloat = 18) -> some View {
        modifier(GlassCard(radius: radius))
    }

    func rotatesWithDevice(_ angle: Double) -> some View {
        rotationEffect(.degrees(angle))
            .animation(.spring(response: 0.35, dampingFraction: 0.8), value: angle)
    }
}

struct CircleIconButton: View {
    let symbol: String
    var size: CGFloat = 40
    var active = false
    var tint: Color = .white
    var angle: Double = 0
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            Image(systemName: symbol)
                .font(.system(size: size * 0.42, weight: .semibold))
                .foregroundStyle(active ? Color.black : tint)
                .frame(width: size, height: size)
                .background(Circle().fill(active ? Palette.accent : Color.white.opacity(0.1)))
                .rotatesWithDevice(angle)
        }
        .buttonStyle(.plain)
    }
}

struct ToastView: View {
    let toast: CaptureToast

    var body: some View {
        HStack(spacing: 8) {
            Image(systemName: toast.symbol)
                .font(.system(size: 13, weight: .semibold))
            Text(toast.text)
                .font(.system(size: 13, weight: .medium))
                .lineLimit(2)
        }
        .foregroundStyle(.white)
        .glassCapsule(padding: 14)
        .transition(.move(edge: .top).combined(with: .opacity))
    }
}

struct ValueChip: View {
    let title: String
    let value: String
    var highlighted = false

    var body: some View {
        VStack(spacing: 1) {
            Text(title)
                .font(.system(size: 9, weight: .semibold))
                .foregroundStyle(.white.opacity(0.55))
            Text(value)
                .font(.system(size: 13, weight: .semibold, design: .monospaced))
                .foregroundStyle(highlighted ? Palette.accent : .white)
        }
        .frame(minWidth: 44)
    }
}

struct SectionHeader: View {
    let title: String

    var body: some View {
        Text(title.uppercased())
            .font(.system(size: 11, weight: .bold))
            .foregroundStyle(.white.opacity(0.5))
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.top, 8)
    }
}

struct ChoiceRow<T: Hashable>: View {
    let title: String
    let options: [T]
    let selection: T
    let label: (T) -> String
    let onSelect: (T) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(title)
                .font(.system(size: 12, weight: .semibold))
                .foregroundStyle(.white.opacity(0.7))
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 6) {
                    ForEach(options, id: \.self) { option in
                        Button {
                            onSelect(option)
                        } label: {
                            Text(label(option))
                                .font(.system(size: 13, weight: .semibold))
                                .foregroundStyle(option == selection ? Color.black : Color.white)
                                .padding(.horizontal, 12)
                                .padding(.vertical, 7)
                                .background(Capsule().fill(option == selection ? Palette.accent : Color.white.opacity(0.1)))
                        }
                        .buttonStyle(.plain)
                    }
                }
            }
        }
    }
}

struct SliderRow: View {
    let title: String
    @Binding var value: Double
    var range: ClosedRange<Double> = 0...1
    var format: (Double) -> String = { String(format: "%.2f", $0) }

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            HStack {
                Text(title)
                    .font(.system(size: 12, weight: .semibold))
                    .foregroundStyle(.white.opacity(0.75))
                Spacer()
                Text(format(value))
                    .font(.system(size: 12, weight: .semibold, design: .monospaced))
                    .foregroundStyle(Palette.accent)
            }
            Slider(value: $value, in: range)
                .tint(Palette.accent)
        }
    }
}

struct ViewportMapper {
    let imageAspect: CGFloat
    let viewSize: CGSize

    var displayedSize: CGSize {
        let viewAspect = viewSize.width / max(viewSize.height, 1)
        if imageAspect > viewAspect {
            return CGSize(width: viewSize.height * imageAspect, height: viewSize.height)
        }
        return CGSize(width: viewSize.width, height: viewSize.width / max(imageAspect, 0.01))
    }

    func point(_ normalized: CGPoint) -> CGPoint {
        let size = displayedSize
        let offsetX = (size.width - viewSize.width) / 2
        let offsetY = (size.height - viewSize.height) / 2
        return CGPoint(x: normalized.x * size.width - offsetX, y: normalized.y * size.height - offsetY)
    }

    func rect(_ normalized: CGRect) -> CGRect {
        let a = point(CGPoint(x: normalized.minX, y: normalized.minY))
        let b = point(CGPoint(x: normalized.maxX, y: normalized.maxY))
        return CGRect(x: a.x, y: a.y, width: b.x - a.x, height: b.y - a.y)
    }
}
