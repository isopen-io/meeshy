import SwiftUI
import MeeshySDK
import MeeshyUI

/// LES TROIS PUCES DE TYPE (#21324, vues P1 et P2) : la légende de la densité ET son filtre. Chaque puce porte la
/// pastille de sa teinte et son nom ; éteinte, elle s'estompe et VoiceOver le dit — l'état ne tient jamais à la seule
/// couleur. Des valeurs et une closure : la vue ne connaît pas le modèle.
struct UnifiedMapKindChips: View {
    let enabled: Set<PublicationKind>
    let onToggle: (PublicationKind) -> Void

    var body: some View {
        HStack(spacing: MeeshySpacing.sm) {
            ForEach(PublicationKind.allCases, id: \.self) { kind in
                UnifiedMapKindChip(kind: kind, isOn: enabled.contains(kind), onToggle: { onToggle(kind) })
            }
        }
    }
}

struct UnifiedMapKindChip: View {
    static let minimumTarget: CGFloat = 44
    static let offOpacity = 0.45
    static let swatchSize: CGFloat = 10

    let kind: PublicationKind
    let isOn: Bool
    let onToggle: () -> Void

    @Environment(\.colorScheme) private var colorScheme

    var body: some View {
        Button(action: onToggle) {
            HStack(spacing: MeeshySpacing.xsPlus) {
                Circle()
                    .fill(Self.color(of: kind))
                    .frame(width: Self.swatchSize, height: Self.swatchSize)
                    .accessibilityHidden(true)
                Text(UnifiedMapPublicationCopy.kind(kind))
                    .font(MeeshyFont.relative(MeeshyFont.smallSize, weight: .semibold))
                    .foregroundStyle(MeeshyColors.textPrimary(isDark: colorScheme == .dark))
                    .strikethrough(!isOn)
                    .lineLimit(1)
            }
            .padding(.horizontal, MeeshySpacing.smPlus)
            .padding(.vertical, MeeshySpacing.xsPlus)
            .meeshyGlass(in: Capsule(), tone: .theme, isInteractive: true)
            .opacity(isOn ? 1 : Self.offOpacity)
            .meeshyMotion(.morph, value: isOn)
            .frame(minHeight: Self.minimumTarget)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(UnifiedMapPublicationCopy.kind(kind))
        .accessibilityValue(UnifiedMapPublicationCopy.chipValue(isOn: isOn))
        .accessibilityAddTraits(isOn ? [.isButton, .isSelected] : .isButton)
        .accessibilityIdentifier("unifiedMap.chip.\(kind.rawValue)")
    }

    static func color(of kind: PublicationKind) -> Color {
        switch kind {
        case .post: return MeeshyColors.publicationPost
        case .reel: return MeeshyColors.publicationReel
        case .story: return MeeshyColors.publicationStory
        }
    }

    static func symbol(of kind: PublicationKind) -> String {
        switch kind {
        case .post: return "text.bubble.fill"
        case .reel: return "play.rectangle.fill"
        case .story: return "circle.dashed"
        }
    }
}
