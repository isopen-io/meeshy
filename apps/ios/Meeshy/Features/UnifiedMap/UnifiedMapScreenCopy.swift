import Foundation
import MeeshySDK

/// Les mots de l'écran de la carte unifiée (#21326) : ses états et ses sorties. Ce qui se dit déjà ailleurs (fermer,
/// personne ne partage, redemander, qui me voit) se relit de `LocationMapCopy` et `SharedLocationAskWording`.
enum UnifiedMapScreenCopy {

    static func notice(_ notice: UnifiedMapNotice) -> String {
        switch notice {
        case .offline:
            return String(localized: "unifiedMap.notice.offline", defaultValue: "Hors ligne · dernières positions connues",
                          bundle: .main)
        case .layerFailed(.people):
            return String(localized: "unifiedMap.notice.people", defaultValue: "Positions indisponibles", bundle: .main)
        case .layerFailed(.publications):
            return String(localized: "unifiedMap.notice.publications", defaultValue: "Publications indisponibles",
                          bundle: .main)
        case .locationRefused:
            return String(localized: "unifiedMap.notice.location",
                          defaultValue: "Position non autorisée · la carte marche sans elle", bundle: .main)
        }
    }

    static func symbol(_ notice: UnifiedMapNotice) -> String {
        switch notice {
        case .offline: return "wifi.slash"
        case .layerFailed: return "exclamationmark.triangle"
        case .locationRefused: return "location.slash"
        }
    }

    static var retry: String {
        String(localized: "unifiedMap.notice.retry", defaultValue: "Réessayer", bundle: .main)
    }

    static var railLoading: String {
        String(localized: "unifiedMap.rail.loading", defaultValue: "Chargement des positions", bundle: .main)
    }

    static var staffDiscover: String {
        String(localized: "unifiedMap.staff.discover", defaultValue: "Outil Découvrir", bundle: .main)
    }

    static var batteryNotAsked: String {
        String(localized: "unifiedMap.battery.failed", defaultValue: "Relevé non demandé, réessaie", bundle: .main)
    }

    // MARK: - Les états vides (#21397)

    /// La couche Publications sans rien dessus : pourquoi, et quoi faire.
    static func emptyPublications(_ emptiness: UnifiedMapPublicationsEmptiness) -> String {
        switch emptiness {
        case .everyKindOff:
            return String(localized: "unifiedMap.empty.kindsOff",
                          defaultValue: "Tous les types sont éteints · touche une puce pour en rallumer un", bundle: .main)
        case .nothingHere:
            return String(localized: "unifiedMap.empty.publications",
                          defaultValue: "Aucune publication par ici · déplace ou dézoome la carte", bundle: .main)
        }
    }

    static func emptyPublicationsSymbol(_ emptiness: UnifiedMapPublicationsEmptiness) -> String {
        switch emptiness {
        case .everyKindOff: return "circle.slash"
        case .nothingHere: return "map"
        }
    }

    /// La liste des zones, quand le cadre n'en a aucune à ouvrir.
    static var zonesEmpty: String {
        String(localized: "unifiedMap.empty.zones", defaultValue: "Aucune zone à ouvrir dans ce cadre", bundle: .main)
    }

    /// E1 sans personne à qui redemander : choisir dans mes cercles avec qui partager ma position.
    static var shareWithCircles: String {
        String(localized: "unifiedMap.empty.shareWithCircles", defaultValue: "Choisir dans mes cercles", bundle: .main)
    }
}
