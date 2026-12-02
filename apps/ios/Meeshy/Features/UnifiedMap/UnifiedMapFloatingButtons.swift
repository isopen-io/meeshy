import SwiftUI
import MeeshySDK
import MeeshyUI

/// LES TROIS BOUTONS FLOTTANTS, à droite (#21324, vues P1 à P5) : l'affichage des publications (densité → épingles →
/// liste), le fond de carte (plan → satellite → relief), ma position. Chacun dit à VoiceOver son état courant. Des
/// valeurs et des closures : la vue ne connaît pas le modèle.
struct UnifiedMapFloatingButtons: View {
    let mode: UnifiedMapPublicationMode
    let style: UnifiedMapStyle
    let isLocationRefused: Bool
    let onCycleMode: () -> Void
    let onCycleStyle: () -> Void
    let onLocate: () -> Void

    var body: some View {
        VStack(spacing: MeeshySpacing.sm) {
            MeeshyGlassButton(systemImage: Self.symbol(of: mode), label: UnifiedMapPublicationCopy.modeButton,
                              value: UnifiedMapPublicationCopy.mode(mode), size: .s44, action: onCycleMode)
                .accessibilityIdentifier("unifiedMap.button.mode")
            MeeshyGlassButton(systemImage: Self.symbol(of: style), label: UnifiedMapPublicationCopy.styleButton,
                              value: UnifiedMapPublicationCopy.style(style), size: .s44, action: onCycleStyle)
                .accessibilityIdentifier("unifiedMap.button.style")
            MeeshyGlassButton(systemImage: isLocationRefused ? "location.slash" : "location.fill",
                              label: UnifiedMapPublicationCopy.locate(isRefused: isLocationRefused), size: .s44,
                              action: onLocate)
                .accessibilityIdentifier("unifiedMap.button.locate")
        }
    }

    static func symbol(of mode: UnifiedMapPublicationMode) -> String {
        switch mode {
        case .density: return "circle.hexagongrid.fill"
        case .pins: return "mappin.and.ellipse"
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
