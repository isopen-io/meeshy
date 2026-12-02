import Foundation
import MeeshySDK

/// Les mots de la couche Publications de la carte unifiée (#21324) : puces, boutons flottants, feuille d'une zone.
/// Une clé par sens, sept langues dans `Localizable.xcstrings`. Aucun de ces mots ne dit un compte.
enum UnifiedMapPublicationCopy {

    // MARK: - Les puces

    /// Le nom d'un type sur sa puce : « Posts », « Réels », « Stories ».
    static func kind(_ kind: PublicationKind) -> String {
        switch kind {
        case .post: return String(localized: "unifiedMap.kind.post", defaultValue: "Posts", bundle: .main)
        case .reel: return String(localized: "unifiedMap.kind.reel", defaultValue: "Réels", bundle: .main)
        case .story: return String(localized: "unifiedMap.kind.story", defaultValue: "Stories", bundle: .main)
        }
    }

    /// L'étiquette d'UNE publication dans une liste : « Post », « Réel », « Story ».
    static func kindTag(_ kind: PublicationKind) -> String {
        switch kind {
        case .post: return String(localized: "unifiedMap.kindTag.post", defaultValue: "Post", bundle: .main)
        case .reel: return String(localized: "unifiedMap.kindTag.reel", defaultValue: "Réel", bundle: .main)
        case .story: return String(localized: "unifiedMap.kindTag.story", defaultValue: "Story", bundle: .main)
        }
    }

    /// Ce que VoiceOver dit de l'état d'une puce : la couleur seule ne le dit à personne.
    static func chipValue(isOn: Bool) -> String {
        isOn
            ? String(localized: "unifiedMap.chip.on", defaultValue: "Affiché sur la carte", bundle: .main)
            : String(localized: "unifiedMap.chip.off", defaultValue: "Masqué", bundle: .main)
    }

    // MARK: - Les boutons flottants

    static var modeButton: String {
        String(localized: "unifiedMap.button.mode", defaultValue: "Affichage des publications", bundle: .main)
    }

    static func mode(_ mode: UnifiedMapPublicationMode) -> String {
        switch mode {
        case .density: return String(localized: "unifiedMap.mode.density", defaultValue: "Densité", bundle: .main)
        case .pins: return String(localized: "unifiedMap.mode.pins", defaultValue: "Épingles", bundle: .main)
        case .list: return String(localized: "unifiedMap.mode.list", defaultValue: "Liste", bundle: .main)
        }
    }

    static var styleButton: String {
        String(localized: "unifiedMap.button.style", defaultValue: "Fond de carte", bundle: .main)
    }

    static func style(_ style: UnifiedMapStyle) -> String {
        switch style {
        case .standard: return String(localized: "unifiedMap.style.standard", defaultValue: "Plan", bundle: .main)
        case .satellite: return String(localized: "unifiedMap.style.satellite", defaultValue: "Satellite", bundle: .main)
        case .relief: return String(localized: "unifiedMap.style.relief", defaultValue: "Relief", bundle: .main)
        }
    }

    static func locate(isRefused: Bool) -> String {
        isRefused
            ? String(localized: "unifiedMap.button.locateRefused", defaultValue: "Ma position, accès non autorisé",
                     bundle: .main)
            : String(localized: "unifiedMap.button.locate", defaultValue: "Aller à ma position", bundle: .main)
    }

    // MARK: - La feuille d'une zone

    static var zoneTitle: String {
        String(localized: "unifiedMap.zone.title", defaultValue: "Dans cette zone", bundle: .main)
    }

    static var zoneClose: String {
        String(localized: "unifiedMap.zone.close", defaultValue: "Fermer la zone", bundle: .main)
    }

    static var zonesList: String {
        String(localized: "unifiedMap.zones.list", defaultValue: "Zones de publications", bundle: .main)
    }

    static func tab(_ tab: UnifiedMapZoneTab) -> String {
        switch tab {
        case .publications:
            return String(localized: "unifiedMap.zone.tab.publications", defaultValue: "Publications", bundle: .main)
        case .friends:
            return String(localized: "unifiedMap.zone.tab.friends", defaultValue: "Mes amis", bundle: .main)
        case .close:
            return String(localized: "unifiedMap.zone.tab.close", defaultValue: "Mes proches", bundle: .main)
        case .blood:
            return String(localized: "unifiedMap.zone.tab.blood", defaultValue: "Mon sang", bundle: .main)
        }
    }

    static func headline(_ headline: UnifiedMapZoneHeadline) -> String {
        switch headline {
        case .mostly(.post):
            return String(localized: "unifiedMap.zone.headline.post", defaultValue: "surtout des posts", bundle: .main)
        case .mostly(.reel):
            return String(localized: "unifiedMap.zone.headline.reel", defaultValue: "surtout des réels", bundle: .main)
        case .mostly(.story):
            return String(localized: "unifiedMap.zone.headline.story", defaultValue: "surtout des stories", bundle: .main)
        case .mixed:
            return String(localized: "unifiedMap.zone.headline.mixed", defaultValue: "zone mêlée", bundle: .main)
        }
    }

    static func empty(_ tab: UnifiedMapZoneTab) -> String {
        switch tab {
        case .publications:
            return String(localized: "unifiedMap.zone.empty.publications",
                          defaultValue: "Aucune publication à montrer ici.", bundle: .main)
        case .friends:
            return String(localized: "unifiedMap.zone.empty.friends",
                          defaultValue: "Aucun ami ne partage sa position.", bundle: .main)
        case .close:
            return String(localized: "unifiedMap.zone.empty.close",
                          defaultValue: "Aucun proche ne partage sa position.", bundle: .main)
        case .blood:
            return String(localized: "unifiedMap.zone.empty.blood",
                          defaultValue: "Personne de ton sang ne partage sa position.", bundle: .main)
        }
    }

    // MARK: - Les distances d'une personne

    /// « à 400 m de la zone », « à environ 1 km de la zone » pour un partage flou ; `nil` quand elle ne se calcule pas.
    static func fromZone(_ distance: UnifiedMapDistance, locale: Locale) -> String? {
        switch distance {
        case let .exact(meters, _):
            return String(format: String(localized: "unifiedMap.zone.fromZone", defaultValue: "à %@ de la zone",
                                         bundle: .main), LocationMapCopy.distance(meters, locale: locale))
        case let .approximate(meters):
            return String(format: String(localized: "unifiedMap.zone.fromZoneApprox",
                                         defaultValue: "à environ %@ de la zone", bundle: .main),
                          LocationMapCopy.distance(meters, locale: locale))
        case .unknown:
            return nil
        }
    }

    /// « 1,2 km de moi », « environ 3 km de moi » ; `nil` sans ma position.
    static func fromMe(_ distance: UnifiedMapDistance, locale: Locale) -> String? {
        switch distance {
        case let .exact(meters, _):
            return String(format: String(localized: "unifiedMap.zone.fromMe", defaultValue: "%@ de moi",
                                         bundle: .main), LocationMapCopy.distance(meters, locale: locale))
        case let .approximate(meters):
            return String(format: String(localized: "unifiedMap.zone.fromMeApprox", defaultValue: "environ %@ de moi",
                                         bundle: .main), LocationMapCopy.distance(meters, locale: locale))
        case .unknown:
            return nil
        }
    }

    /// La ligne sous le nom : « à 400 m de la zone · 1,2 km de moi ». Ce qui ne se calcule pas se tait.
    static func distances(_ row: UnifiedMapZonePersonRow, locale: Locale) -> String? {
        let parts = [fromZone(row.fromZone, locale: locale), fromMe(row.fromMe, locale: locale)].compactMap { $0 }
        return parts.isEmpty ? nil : parts.joined(separator: " · ")
    }
}
