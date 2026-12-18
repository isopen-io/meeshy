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
    /// La carte est déjà sur ma position : le bouton se vide (#24118).
    var isOnMe = false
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
            MeeshyGlassButton(systemImage: Self.symbol(of: style), label: UnifiedMapPublicationCopy.styleButton,
                              value: UnifiedMapPublicationCopy.style(style), size: UnifiedMapSizing.chromeButton,
                              action: onCycleStyle)
                .accessibilityIdentifier("unifiedMap.button.style")
                .modifier(UnifiedMapChromePresenceModifier(presence: stylePresence))
            MeeshyGlassButton(systemImage: UnifiedMapLocateGlyph.symbol(isRefused: isLocationRefused, isOnMe: isOnMe),
                              label: UnifiedMapPublicationCopy.locate(isRefused: isLocationRefused),
                              size: UnifiedMapSizing.chromeButton, action: onLocate)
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

/// LE BOUTON « MA POSITION » (#24118) : vide quand la carte est déjà sur moi, plein quand le toucher m'y ramène, barré
/// quand la position est refusée. « Sur moi » se lit au centre de l'écran et à un zoom proche — pas au pixel près : la
/// caméra me remonte au-dessus de ma fiche (`UnifiedMapCamera.located`).
nonisolated enum UnifiedMapLocateGlyph {
    /// Au-delà de cette étendue (≈ 28 km), le toucher rapproche encore : la carte n'est pas « sur moi ».
    static let closeEnoughLatitudeDelta = 0.25
    /// La part de l'écran, de chaque côté du centre, où ma position compte comme centrée.
    static let centralShare = 0.25

    static func isOnMe(_ viewport: LocationMapViewport?, me: UnifiedMapPoint?) -> Bool {
        guard let viewport, let me, viewport.latitudeDelta <= closeEnoughLatitudeDelta else { return false }
        let point = viewport.point(latitude: me.latitude, longitude: me.longitude)
        return abs(Double(point.x) - viewport.width / 2) <= viewport.width * centralShare
            && abs(Double(point.y) - viewport.height / 2) <= viewport.height * centralShare
    }

    static func symbol(isRefused: Bool, isOnMe: Bool) -> String {
        if isRefused { return "location.slash" }
        return isOnMe ? "location" : "location.fill"
    }
}
