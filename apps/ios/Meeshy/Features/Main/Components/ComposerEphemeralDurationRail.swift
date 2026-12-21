import SwiftUI
import MeeshySDK
import MeeshyUI

/// **Le rail des durées de l'éphémère** (#8303), dans la bande de la barre : « Désactivé », la flamme-œil,
/// puis chaque durée. Armer l'éphémère depuis la baguette l'ouvre ; il ne vit pas dans le menu (#24574).
/// Un choix le referme (#24592) : le détail « Éphémère armé · durée » prend alors sa place, puis part seul.
/// Choisir est sans haptique.
struct ComposerEphemeralDurationRail: View {
    let choice: Binding<EphemeralChoice?>
    let offTint: Color
    let selectedFill: Color
    let dark: Bool
    /// Un choix fait : la barre referme le rail.
    let onChosen: () -> Void

    private var tint: Color { ComposerProtection.ephemeral.tint }

    var body: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: MeeshySpacing.sm) {
                offChip
                ForEach(EphemeralChoice.menu) { durationChip($0) }
            }
            .padding(.horizontal, ComposerFieldBandEmojiRow.edgeInset)
            .padding(.vertical, MeeshySpacing.sm)
        }
        .mask(ComposerFieldBandEmojiRow.edgeFade)
        .background(
            RoundedRectangle(cornerRadius: MeeshyRadius.lg)
                .fill(dark ? Color.black.opacity(0.3) : Color.white.opacity(0.9))
                .overlay(RoundedRectangle(cornerRadius: MeeshyRadius.lg)
                    .stroke(tint.opacity(0.2), lineWidth: MeeshyBorder.hairline))
        )
        .padding(.horizontal, MeeshySpacing.sm)
    }

    private var offChip: some View {
        let isOff = choice.wrappedValue == nil
        return Button { choice.wrappedValue = nil; onChosen() } label: {
            Text(String(localized: "composer.ephemeral.off", defaultValue: "Désactivé", bundle: .main))
                .font(.caption).fontWeight(.semibold)
                .foregroundStyle(isOff ? Color.white : offTint)
                .padding(.horizontal, MeeshySpacing.mdPlus)
                .padding(.vertical, MeeshySpacing.xsPlus)
                .background(Capsule().fill(isOff ? selectedFill : dark ? Color.white.opacity(0.08) : Color.black.opacity(0.04)))
        }
        .accessibilityAddTraits(isOff ? .isSelected : [])
    }

    /// La flamme-œil porte son pictogramme et son libellé, une durée porte la flamme et ses secondes.
    private func durationChip(_ duration: EphemeralChoice) -> some View {
        let isSelected = choice.wrappedValue == duration
        return Button { choice.wrappedValue = duration; onChosen() } label: {
            HStack(spacing: MeeshySpacing.xs) {
                if duration == .afterRead {
                    FlameEyeGlyph(size: 13, tint: isSelected ? .white : tint)
                } else {
                    Image(systemName: MessageProtectionSymbols.ephemeralFilled)
                        .font(.caption2)
                }
                Text(EphemeralChoiceCopy.chipLabel(duration))
                    .font(.caption).fontWeight(.semibold)
            }
            .foregroundColor(isSelected ? .white : tint)
            .padding(.horizontal, MeeshySpacing.mdPlus)
            .padding(.vertical, MeeshySpacing.xsPlus)
            .background(
                Capsule()
                    .fill(isSelected ? tint : tint.opacity(0.1))
                    .overlay(Capsule().stroke(tint.opacity(0.3), lineWidth: MeeshyBorder.hairline))
            )
        }
        .accessibilityLabel(EphemeralChoiceCopy.displayLabel(duration))
        .accessibilityAddTraits(isSelected ? .isSelected : [])
    }
}
