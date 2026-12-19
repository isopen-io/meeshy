import SwiftUI
import MeeshySDK
import MeeshyUI

/// Ce que montre le bouton « ma position » : la carte est ailleurs (le toucher m'y ramène), elle est déjà sur moi, ou
/// l'accès à ma position est refusé.
nonisolated enum LocationMapLocateState: Equatable, Sendable {
    case away, onMe, refused

    /// Au-delà de cette étendue (≈ 28 km), le toucher rapproche encore : la carte n'est pas « sur moi ».
    static let closeEnoughLatitudeDelta = 0.25
    /// La part de l'écran, de chaque côté du centre, où ma position compte comme centrée.
    static let centralShare = 0.25

    /// « Sur moi » se lit au centre de l'écran et à un zoom proche, pas au pixel près : la carte unifiée me remonte
    /// au-dessus de ma fiche (`UnifiedMapCamera.located`) (#24118). Le refus l'emporte.
    static func make(isRefused: Bool, viewport: LocationMapViewport?,
                     me: (latitude: Double, longitude: Double)?) -> LocationMapLocateState {
        if isRefused { return .refused }
        guard let viewport, let me, viewport.latitudeDelta <= closeEnoughLatitudeDelta else { return .away }
        let point = viewport.point(latitude: me.latitude, longitude: me.longitude)
        let isCentered = abs(Double(point.x) - viewport.width / 2) <= viewport.width * centralShare
            && abs(Double(point.y) - viewport.height / 2) <= viewport.height * centralShare
        return isCentered ? .onMe : .away
    }
}

/// Les glyphes des contrôles de carte : les mêmes sur toutes les cartes.
nonisolated enum LocationMapControlGlyph {
    static let compass = "location.north.line"

    static func locate(_ state: LocationMapLocateState) -> String {
        switch state {
        case .away: return "location.fill"
        case .onMe: return "location"
        case .refused: return "location.slash"
        }
    }

    static func style(_ style: UnifiedMapStyle) -> String {
        switch style {
        case .standard: return "map"
        case .satellite: return "globe.europe.africa.fill"
        case .relief: return "mountain.2.fill"
        }
    }
}

/// Les identifiants d'accessibilité des contrôles : les mêmes sur toutes les cartes.
nonisolated enum LocationMapControlID {
    static let style = "locationMap.control.style"
    static let locate = "locationMap.control.locate"
    static let compass = "locationMap.control.compass"
}

/// Ce que les contrôles disent à VoiceOver.
enum LocationMapControlCopy {
    static var style: String {
        String(localized: "unifiedMap.button.style", defaultValue: "Fond de carte", bundle: .main)
    }

    static func style(_ style: UnifiedMapStyle) -> String {
        switch style {
        case .standard: return String(localized: "unifiedMap.style.standard", defaultValue: "Plan", bundle: .main)
        case .satellite: return String(localized: "unifiedMap.style.satellite", defaultValue: "Satellite", bundle: .main)
        case .relief: return String(localized: "unifiedMap.style.relief", defaultValue: "Relief", bundle: .main)
        }
    }

    static func locate(_ state: LocationMapLocateState) -> String {
        state == .refused
            ? String(localized: "unifiedMap.button.locateRefused", defaultValue: "Ma position, accès non autorisé",
                     bundle: .main)
            : String(localized: "unifiedMap.button.locate", defaultValue: "Aller à ma position", bundle: .main)
    }

    static var compass: String {
        String(localized: "locationMap.northUp", defaultValue: "Remettre le nord en haut", bundle: .main)
    }
}

/// LES CONTRÔLES DE CARTE (#24908) : le fond (plan → satellite → relief), ma position et la boussole, un seul
/// composant pour toutes les cartes en forme « grand » et « choix ». Même glyphe, même nom, même identifiant et même
/// dessin partout : 36 pt dessinés, cible de 44 (#24074). Le fond n'est posé que si l'hôte le fait tourner ; la
/// boussole n'apparaît que sur une carte tournée dont l'hôte sait remettre le nord. Des valeurs et des closures : la
/// vue ne connaît pas le modèle.
struct LocationMapControls: View {
    var style: UnifiedMapStyle?
    let locate: LocationMapLocateState
    var viewport: LocationMapViewport?
    var onCycleStyle: () -> Void = {}
    let onLocate: () -> Void
    var onNorth: (() -> Void)?
    /// Ce que la loi du chrome de la carte unifiée sert de chaque bouton à l'instant (`UnifiedMapChrome`).
    var stylePresence = UnifiedMapChromePresence.shown
    var locatePresence = UnifiedMapChromePresence.shown

    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    static let size: MeeshyGlassButtonSize = .s36

    var body: some View {
        VStack(spacing: MeeshySpacing.sm) {
            if let style {
                MeeshyGlassButton(systemImage: LocationMapControlGlyph.style(style), label: LocationMapControlCopy.style,
                                  value: LocationMapControlCopy.style(style), size: Self.size, action: onCycleStyle)
                    .accessibilityIdentifier(LocationMapControlID.style)
                    .modifier(UnifiedMapChromePresenceModifier(presence: stylePresence))
            }
            MeeshyGlassButton(systemImage: LocationMapControlGlyph.locate(locate),
                              label: LocationMapControlCopy.locate(locate), size: Self.size, action: onLocate)
                .accessibilityIdentifier(LocationMapControlID.locate)
                .modifier(UnifiedMapChromePresenceModifier(presence: locatePresence))
            compass
        }
        .animation(MeeshyMotion.animation(.morph, reduce: reduceMotion), value: viewport?.isNorthUp ?? true)
    }

    /// LA BOUSSOLE (#19622) : absente tant que la carte est au nord ; dès qu'elle tourne, son aiguille suit le cap, et
    /// la toucher remet le nord en haut.
    @ViewBuilder
    private var compass: some View {
        if let onNorth, let viewport, !viewport.isNorthUp {
            MeeshyGlassButton(label: LocationMapControlCopy.compass, size: Self.size, action: onNorth) {
                Image(systemName: LocationMapControlGlyph.compass)
                    .rotationEffect(.degrees(viewport.compassNeedleDegrees))
            }
            .accessibilityIdentifier(LocationMapControlID.compass)
            .transition(reduceMotion ? .opacity : .scale.combined(with: .opacity))
        }
    }
}

/// Le fond se retient d'une carte à l'autre (#24908) : celui que la carte unifiée garde déjà, que toutes les cartes
/// en forme « grand » lisent et font tourner.
enum LocationMapStyleMemory {
    static func load(from store: UnifiedMapPreferenceStoring = UnifiedMapDefaultsPreferences()) -> UnifiedMapStyle {
        store.style
    }

    static func cycled(from style: UnifiedMapStyle,
                       store: UnifiedMapPreferenceStoring = UnifiedMapDefaultsPreferences()) -> UnifiedMapStyle {
        let next = style.next
        store.style = next
        return next
    }
}
