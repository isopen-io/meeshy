import MeeshyUI
import SwiftUI

/// **L'étape d'un ajout, sur sa tuile ou sa ligne** (#26945) : il se chiffre, puis il part, et de combien. Le symbole dit l'étape, l'anneau
/// et le chiffre l'avancée. L'élément s'ouvre déjà : rien ici ne prend le toucher.
struct KernelUnderWayMark: ViewModifier {
    enum Place { case tile, line }

    let entry: KernelEntry
    let place: Place

    func body(content: Content) -> some View {
        if entry.isUnderWay, let add = KernelAddsUnderWay.shared.add(entry.id) {
            content.modifier(KernelUnderWayFollowing(add: add, place: place))
        } else {
            content
        }
    }
}

private struct KernelUnderWayFollowing: ViewModifier {
    @ObservedObject var add: KernelAdd
    let place: KernelUnderWayMark.Place
    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    @Environment(\.meeshyForceReduceMotion) private var forcedReduceMotion

    func body(content: Content) -> some View {
        let step = KernelUnderWayStep(add.stage)
        Group {
            switch place {
            case .tile:
                content.overlay { if let step { tile(step).transition(.opacity) } }
            case .line:
                HStack(spacing: MeeshySpacing.sm) {
                    content
                    if let step { line(step) }
                }
            }
        }
        .animation(MeeshyMotion.shouldReduce(system: systemReduceMotion, userForced: forcedReduceMotion) ? nil : .easeOut(duration: 0.25), value: step == nil)
        .accessibilityValue(step?.spoken ?? "")
    }

    private func tile(_ step: KernelUnderWayStep) -> some View {
        ZStack {
            Color.black.opacity(0.38)
            VStack(spacing: MeeshySpacing.xs) {
                ring(step, diameter: 44, tone: .deep)
                Text(step.title).font(.caption2.weight(.semibold)).foregroundStyle(MeeshyColors.mediaChromeForeground)
                    .lineLimit(1).minimumScaleFactor(0.7).padding(.horizontal, MeeshySpacing.xs)
            }
            .dynamicTypeSize(...DynamicTypeSize.xxLarge)
        }
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }

    private func line(_ step: KernelUnderWayStep) -> some View {
        HStack(spacing: MeeshySpacing.xsPlus) {
            Text(step.words).font(.caption.weight(.medium)).monospacedDigit().foregroundStyle(.secondary).lineLimit(1)
            ring(step, diameter: 28, tone: nil)
        }
        .accessibilityHidden(true)
    }

    private func ring(_ step: KernelUnderWayStep, diameter: CGFloat, tone: MeeshyGlassTone?) -> some View {
        MeeshyProgressRing(progress: step.progress, label: nil, diameter: diameter, showsPercent: false, tone: tone) {
            VStack(spacing: 0) {
                Image(systemName: step.symbol).font(MeeshyFont.relative(diameter * 0.26, weight: .bold))
                if place == .tile, step.isMoving {
                    Text(KernelQueueCopy.percent(step.progress)).font(MeeshyFont.relative(diameter * 0.22, weight: .bold)).monospacedDigit()
                        .lineLimit(1).minimumScaleFactor(0.7)
                }
            }
            .foregroundStyle(place == .tile ? AnyShapeStyle(MeeshyColors.mediaChromeForeground) : AnyShapeStyle(.secondary))
        }
    }
}

/// Ce qu'une étape montre et dit ; `nil`, gardé : plus rien à dire.
struct KernelUnderWayStep: Equatable {
    let title: String
    let symbol: String
    let progress: Double
    /// En route : son avancée se chiffre.
    let isMoving: Bool

    init?(_ stage: KernelAdd.Stage) {
        switch stage {
        case .waiting:
            (title, symbol, progress, isMoving) = (String(localized: "kernel.add.waiting", defaultValue: "En attente"), "clock", 0, false)
        case .sealing(let fraction):
            (title, symbol, progress, isMoving) = (String(localized: "kernel.add.sealing", defaultValue: "Chiffrement"), "lock.fill", fraction, true)
        case .sending(let fraction):
            (title, symbol, progress, isMoving) = (String(localized: "kernel.add.sending", defaultValue: "Envoi"), "arrow.up", fraction, true)
        case .kept: return nil
        }
    }

    var words: String { isMoving ? "\(title) \(KernelQueueCopy.percent(progress))" : title }
    var spoken: String { words }
}

/// L'écran du Kernel suit les ajouts en route : gardés, leur liste prend le relais.
struct KernelUnderWayFollower: ViewModifier {
    let model: KernelVaultModel
    @ObservedObject var adds: KernelAddsUnderWay

    func body(content: Content) -> some View {
        content
            .onAppear { adds.screenCame() }
            .onDisappear { adds.screenLeft() }
            .task(id: "\(adds.kept.count)/\(adds.adds.count)") { await adds.handOver(to: model) }
    }
}
