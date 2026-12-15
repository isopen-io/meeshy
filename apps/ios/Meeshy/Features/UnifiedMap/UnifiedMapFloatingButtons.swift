import SwiftUI
import MeeshySDK
import MeeshyUI

/// LES TROIS BOUTONS FLOTTANTS, à droite (#21324, vues P1 à P5 ; 36 pt dessinés, cible de 44, #24074) : l'affichage des publications (densité → épingles →
/// liste), le fond de carte (plan → satellite → relief), ma position. Chacun dit à VoiceOver son état courant. Des
/// valeurs et des closures : la vue ne connaît pas le modèle.
struct UnifiedMapFloatingButtons: View {
    let mode: UnifiedMapPublicationMode
    let style: UnifiedMapStyle
    let isLocationRefused: Bool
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
                              value: UnifiedMapPublicationCopy.mode(mode), size: UnifiedMapDensity.chromeButton,
                              action: onCycleMode)
                .accessibilityIdentifier("unifiedMap.button.mode")
                .modifier(UnifiedMapChromePresenceModifier(presence: modePresence))
            MeeshyGlassButton(systemImage: Self.symbol(of: style), label: UnifiedMapPublicationCopy.styleButton,
                              value: UnifiedMapPublicationCopy.style(style), size: UnifiedMapDensity.chromeButton,
                              action: onCycleStyle)
                .accessibilityIdentifier("unifiedMap.button.style")
                .modifier(UnifiedMapChromePresenceModifier(presence: stylePresence))
            MeeshyGlassButton(systemImage: isLocationRefused ? "location.slash" : "location.fill",
                              label: UnifiedMapPublicationCopy.locate(isRefused: isLocationRefused),
                              size: UnifiedMapDensity.chromeButton, action: onLocate)
                .accessibilityIdentifier("unifiedMap.button.locate")
                .modifier(UnifiedMapChromePresenceModifier(presence: locatePresence))
        }
    }

    static func symbol(of mode: UnifiedMapPublicationMode) -> String {
        switch mode {
        case .density: return "circle.hexagongrid.fill"
        case .pins: return MeeshySymbol.pin
        case .list: return "list.bullet"
        }
    }

    static func symbol(of style: UnifiedMapStyle) -> String {
        switch style {
        case .standard: return "map"
        case .satellite: return "globe.europe.africa.fill"
        case .relief: return "mountain.2.fill"
        }
    }
}
