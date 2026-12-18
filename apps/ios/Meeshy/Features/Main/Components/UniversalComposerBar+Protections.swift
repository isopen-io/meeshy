import SwiftUI
import MeeshySDK
import MeeshyUI
import AVFoundation
import Combine
import MeeshySDK

// MARK: - Extracted from UniversalComposerBar.swift

// ============================================================================
// MARK: - Bascules de protection & d'effets
// ============================================================================
//
// Découpage mécanique du fichier (#4104, budget 800–1100 lignes/fichier) —
// porte les bascules de protection (éphémère, flou, vue unique) et
// d'effets (effets ponctuels, effets permanents pour les commentaires).
// Fond aussi l'extension qui vivait en fin de fichier. Aucun changement de
// comportement, seulement un déplacement de lignes.

extension UniversalComposerBar {

    // ========================================================================
    // MARK: - Ephemeral Duration Picker
    // ========================================================================

    /// La flamme-œil, 15 s, puis les durées existantes (#8303).
    var ephemeralDurationPicker: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: MeeshySpacing.sm) {
                Button {
                    HapticFeedback.light()
                    ephemeralChoice.wrappedValue = nil
                } label: {
                    Text(String(localized: "composer.ephemeral.off", defaultValue: "Désactivé", bundle: .main))
                        .font(.caption).fontWeight(.semibold)
                        .foregroundStyle(ephemeralChoice.wrappedValue == nil ? Color.white : iconTint)
                        .padding(.horizontal, MeeshySpacing.mdPlus)
                        .padding(.vertical, MeeshySpacing.xsPlus)
                        .background(
                            Capsule()
                                .fill(ephemeralChoice.wrappedValue == nil
                                      ? servedAccent
                                      : style == .dark ? Color.white.opacity(0.08) : Color.black.opacity(0.04))
                        )
                }

                ForEach(EphemeralChoice.menu) { choice in
                    ephemeralChoiceChip(choice)
                }
            }
            .padding(.horizontal, ComposerFieldBandEmojiRow.edgeInset)
            .padding(.vertical, MeeshySpacing.sm)
        }
        .mask(ComposerFieldBandEmojiRow.edgeFade)
        .background(
            RoundedRectangle(cornerRadius: MeeshyRadius.lg)
                .fill(railSurface)
                .overlay(
                    RoundedRectangle(cornerRadius: MeeshyRadius.lg)
                        .stroke(ComposerProtection.ephemeral.tint.opacity(0.2), lineWidth: MeeshyBorder.hairline)
                )
        )
        .padding(.horizontal, MeeshySpacing.sm)
    }

    /// Le rail qui s'ouvre au-dessus de la barre d'outils garde cette marge
    /// avec le bord HAUT du verre (#7966).
    static let railTopInset: CGFloat = 8

    /// Le fond commun des rails du composeur — durée éphémère, effets.
    var railSurface: Color {
        style == .dark || isDark ? Color.black.opacity(0.3) : Color.white.opacity(0.9)
    }

    /// Une pastille du sélecteur : la flamme-œil porte son pictogramme et son
    /// libellé, une durée porte la flamme et ses secondes.
    func ephemeralChoiceChip(_ choice: EphemeralChoice) -> some View {
        let isSelected = ephemeralChoice.wrappedValue == choice
        let tint = ComposerProtection.ephemeral.tint
        return Button {
            HapticFeedback.light()
            ephemeralChoice.wrappedValue = choice
        } label: {
            HStack(spacing: MeeshySpacing.xs) {
                if choice == .afterRead {
                    FlameEyeGlyph(size: 13, tint: isSelected ? .white : tint)
                } else {
                    Image(systemName: MessageProtectionSymbols.ephemeralFilled)
                        .font(.caption2)
                }
                Text(EphemeralChoiceCopy.chipLabel(choice))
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
        .accessibilityLabel(EphemeralChoiceCopy.displayLabel(choice))
        .accessibilityAddTraits(isSelected ? .isSelected : [])
    }

    // ========================================================================
    // MARK: - La teinte de la barre (#7667)
    // ========================================================================

    /// La protection armée la plus forte — éphémère > vue unique > flou. Lue
    /// depuis les bascules de la barre elle-même : aucun hôte ne peut oublier
    /// de la substituer.
    var dominantProtection: ComposerProtection? {
        ComposerProtection.dominant(
            ephemeral: ephemeralChoice.wrappedValue != nil || imposedProtection.ephemeral != nil,
            viewOnce: isViewOnceEnabled.wrappedValue,
            blurred: isBlurEnabled.wrappedValue
        )
    }

    /// L'accent que TOUTE la barre sert à ses enfants : dépôt, vignettes,
    /// forme d'onde, bouton d'envoi.
    var servedAccentHex: String {
        ComposerProtection.servedAccent(
            for: dominantProtection,
            hostAccent: accentColor,
            hostSecondary: secondaryColor
        ).primary
    }

    /// Le jeton d'état quand une protection est armée — jamais `Color(hex:)`
    /// d'une variable pour une teinte que le design system déclare déjà.
    var servedAccent: Color {
        dominantProtection?.tint ?? Color(hex: accentColor)
    }

    var servedSecondary: Color {
        dominantProtection?.tint ?? Color(hex: secondaryColor)
    }

    /// La teinte de TOUTES les icônes de la barre (#9121) — la couleur de
    /// l'effet armé, sinon la couleur commune des icônes du thème.
    var iconTint: Color {
        ComposerIconTint.resolve(
            protection: dominantProtection,
            hasMessageEffect: pendingEffects.wrappedValue.hasAnyEffect
        ).color(common: commonIconColor, isDark: iconSurfaceIsDark)
    }

    /// La couleur d'une bascule ARMÉE : celle de SA protection, à l'encre du
    /// schéma — l'éphémère armé et les icônes qu'il teinte ont le même rouge.
    func armedTint(_ protection: ComposerProtection) -> Color {
        ComposerIconTint.protection(protection).color(common: commonIconColor, isDark: iconSurfaceIsDark)
    }

    private var commonIconColor: Color {
        style == .dark ? .white.opacity(0.85) : theme.textSecondary
    }

    /// Le verre est sombre sous le style sombre (story, média) comme sous le
    /// thème sombre.
    private var iconSurfaceIsDark: Bool {
        style == .dark || isDark
    }

    var armedProtections: ComposerArmedProtections {
        .init(ephemeral: ephemeralChoice.wrappedValue, blurred: isBlurEnabled.wrappedValue, viewOnce: isViewOnceEnabled.wrappedValue)
    }
}
