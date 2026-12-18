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

    /// Le rail des durées de l'éphémère, dans la bande (#8303, #24574).
    var ephemeralDurationPicker: some View {
        ComposerEphemeralDurationRail(choice: ephemeralChoice, offTint: iconTint, selectedFill: servedAccent,
                                      dark: style == .dark || isDark) {
            meeshyWithMotion(.rise, reduceMotion: reduceMotion) { oneLine.ephemeralRail = false }
        }
    }

    /// Le rail qui s'ouvre au-dessus de la barre d'outils garde cette marge
    /// avec le bord HAUT du verre (#7966).
    static let railTopInset: CGFloat = 8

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
        .init(ephemeral: ephemeralChoice.wrappedValue, blurred: isBlurEnabled.wrappedValue, viewOnce: isViewOnceEnabled.wrappedValue,
              effects: pendingEffects.wrappedValue.flags)
    }
}
