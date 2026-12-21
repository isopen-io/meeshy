import SwiftUI
import MeeshySDK
import MeeshyUI

/// LES TROIS BOUTONS FLOTTANTS, à droite (#21324, vues P1 à P5 ; 36 pt dessinés, cible de 44, #24074) : l'affichage des
/// publications (densité → épingles → liste), puis les contrôles communs à toutes les cartes (#24908) — le fond de carte
/// (plan → satellite → relief) et ma position. Chacun dit à VoiceOver son état courant. Des valeurs et des closures :
/// la vue ne connaît pas le modèle.
struct UnifiedMapFloatingButtons: View {
    let mode: UnifiedMapPublicationMode
    let style: UnifiedMapStyle
    /// Ma position : ailleurs, déjà sur moi (le bouton se vide, #24118), ou refusée.
    let locate: LocationMapLocateState
    let onCycleMode: () -> Void
    let onCycleStyle: () -> Void
    let onLocate: () -> Void
    /// Ce que la loi du chrome sert de chaque bouton à l'instant (`UnifiedMapChrome`).
    var modePresence = UnifiedMapChromePresence.shown
    var stylePresence = UnifiedMapChromePresence.shown
    var locatePresence = UnifiedMapChromePresence.shown

    var body: some View {
        VStack(spacing: MeeshySpacing.sm) {
            MeeshyGlassButton(systemImage: Self.symbol(of: mode), label: UnifiedMapPublicationCopy.modeButton,
                              value: UnifiedMapPublicationCopy.mode(mode), size: UnifiedMapSizing.chromeButton,
                              action: onCycleMode)
                .accessibilityIdentifier("unifiedMap.button.mode")
                .modifier(UnifiedMapChromePresenceModifier(presence: modePresence))
            LocationMapControls(style: style, locate: locate, onCycleStyle: onCycleStyle, onLocate: onLocate,
                                stylePresence: stylePresence, locatePresence: locatePresence)
        }
    }

    static func symbol(of mode: UnifiedMapPublicationMode) -> String {
        switch mode {
        case .density: return "circle.hexagongrid.fill"
        case .pins: return MeeshySymbol.pin
        case .list: return "list.bullet"
        }
    }
}
