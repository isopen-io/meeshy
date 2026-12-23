import SwiftUI
import MeeshySDK
import MeeshyUI

/// ARRÊTER LA SONNERIE (#26042) : une grande cloche barrée dans un disque vert, « Arrêter » dessous. Le toucher coupe
/// sans rien répondre ; le maintenir ouvre les réponses, et un anneau se remplit autour du disque pendant ce temps.
struct BringStopControl: View {
    let diameter: CGFloat
    let ink: Color
    let reduceMotion: Bool
    let onStop: () -> Void
    let onHold: () -> Void

    static let hold: Double = 0.4

    var body: some View {
        Button(action: onStop) { EmptyView() }
            .buttonStyle(BringStopStyle(diameter: diameter, ink: ink, reduceMotion: reduceMotion))
            .simultaneousGesture(LongPressGesture(minimumDuration: Self.hold).onEnded { _ in onHold() })
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(BringRingWording.stop)
            .accessibilityHint(BringRingWording.stopHint)
            .accessibilityAddTraits(.isButton)
            .accessibilityAction(.default, onStop)
            .accessibilityAction(named: Text(BringRingWording.reply), onHold)
            .accessibilityIdentifier("bring.incoming.stop")
    }
}

private struct BringStopStyle: ButtonStyle {
    let diameter: CGFloat
    let ink: Color
    let reduceMotion: Bool

    private static let ring: CGFloat = 5

    func makeBody(configuration: Configuration) -> some View {
        VStack(spacing: MeeshySpacing.md) {
            disc(isPressed: configuration.isPressed)
            Text(BringRingWording.stop)
                .font(.title2.weight(.heavy))
                .foregroundStyle(ink)
                .lineLimit(1)
                .minimumScaleFactor(0.6)
                .dynamicTypeSize(...DynamicTypeSize.accessibility3)
        }
        .padding(.horizontal, MeeshySpacing.xl)
        .contentShape(Rectangle())
    }

    private func disc(isPressed: Bool) -> some View {
        Image(systemName: "bell.slash.fill")
            .resizable()
            .scaledToFit()
            .foregroundStyle(MeeshyColors.onMedia)
            .frame(width: diameter * 0.46, height: diameter * 0.46)
            .frame(width: diameter, height: diameter)
            .background(Circle().fill(MeeshyColors.successInk))
            .overlay { Circle().strokeBorder(MeeshyColors.onMedia.opacity(0.35), lineWidth: 1) }
            .overlay { if !reduceMotion { progress(isPressed: isPressed) } }
            .scaleEffect(isPressed && !reduceMotion ? 0.96 : 1)
            .opacity(isPressed && reduceMotion ? 0.8 : 1)
    }

    private func progress(isPressed: Bool) -> some View {
        Circle()
            .trim(from: 0, to: isPressed ? 1 : 0)
            .stroke(MeeshyColors.success, style: StrokeStyle(lineWidth: Self.ring, lineCap: .round))
            .rotationEffect(.degrees(-90))
            .padding(-Self.ring * 1.6)
            .animation(MeeshyMotion.animation(.rise, reduce: reduceMotion), value: isPressed)
    }
}
