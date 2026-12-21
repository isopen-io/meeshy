import SwiftUI
import MeeshySDK
import MeeshyUI

/// Les mots de « Partager ma position » (sept langues dans `Localizable.xcstrings`).
enum ShareMyLocationCopy {
    static var searchLabel: String { String(localized: "locationMap.share.search", defaultValue: "Chercher une personne", bundle: .main) }
    static var searchPrompt: String { String(localized: "locationMap.share.search.prompt", defaultValue: "Nom ou identifiant", bundle: .main) }
    static var searchNone: String { String(localized: "locationMap.share.search.none", defaultValue: "Personne ne correspond.", bundle: .main) }
    static var railLabel: String { String(localized: "locationMap.share.rail.label", defaultValue: "Trier les personnes", bundle: .main) }
    static var rowChosen: String { String(localized: "locationMap.share.row.chosen", defaultValue: "Choisi", bundle: .main) }

    static func sectionTitle(_ section: ShareRecipientSection) -> String {
        switch section {
        case .recents: return String(localized: "locationMap.share.section.recents", defaultValue: "Récents", bundle: .main)
        case .blood: return String(localized: "locationMap.share.section.blood", defaultValue: "Sang", bundle: .main)
        case .close: return String(localized: "locationMap.share.section.close", defaultValue: "Proches", bundle: .main)
        case .friend: return String(localized: "locationMap.share.section.friend", defaultValue: "Amis", bundle: .main)
        case .acquaintance: return String(localized: "locationMap.share.section.acquaintance", defaultValue: "Connaissances", bundle: .main)
        }
    }

    static var title: String { String(localized: "sharedLocation.share.action", defaultValue: "Partager ma position", bundle: .main) }
    static var with: String { String(localized: "locationMap.share.with", defaultValue: "avec", bundle: .main) }
    static var replacePointTitle: String {
        String(localized: "locationMap.share.replacePoint.title", defaultValue: "Montrer ta position réelle ?", bundle: .main)
    }
    static var replacePointMessage: String {
        String(localized: "locationMap.share.replacePoint.message",
               defaultValue: "Ton partage montre un point choisi sur la carte. Tous ceux qui le voient verront ta position réelle à la place.",
               bundle: .main)
    }

    /// Nomme ceux qui passeront du point à la position réelle (#20127) : trois noms au plus, puis « et N autres ».
    static func replacePointMessage(_ audience: (named: [String], others: Int)) -> String {
        let people = audience.named + (audience.others > 0 ? [replacePointOthers(audience.others)] : [])
        guard !people.isEmpty else { return replacePointMessage }
        let format = String(localized: "locationMap.share.replacePoint.messageNamed",
                            defaultValue: "Ton partage montre un point choisi sur la carte. Ta position réelle le remplacera chez %@.",
                            bundle: .main)
        return String(format: format, ListFormatter.localizedString(byJoining: people))
    }

    static func replacePointOthers(_ count: Int) -> String {
        String.localizedStringWithFormat(String(localized: "locationMap.share.replacePoint.others", bundle: .main), count)
    }
    static var replacePointConfirm: String {
        String(localized: "locationMap.share.replacePoint.confirm", defaultValue: "Montrer ma position réelle", bundle: .main)
    }
    static var replacePointKeep: String {
        String(localized: "locationMap.share.replacePoint.keep", defaultValue: "Garder le point choisi", bundle: .main)
    }
    static var chooseLabel: String { String(localized: "locationMap.share.choose", defaultValue: "Avec qui", bundle: .main) }
    static var hourUnit: String { String(localized: "locationMap.share.hour", defaultValue: "heure", bundle: .main) }
    static var hoursUnit: String { String(localized: "locationMap.share.hours", defaultValue: "heures", bundle: .main) }
    static var untilStopped: String { String(localized: "locationMap.share.untilStopped", defaultValue: "Jusqu'à ce que j'arrête", bundle: .main) }
    static var bloodOnly: String { String(localized: "locationMap.share.bloodOnly", defaultValue: "Sang seulement", bundle: .main) }
    static var deniedTitle: String {
        String(localized: "locationMap.share.denied.title", defaultValue: "Meeshy n'a pas accès à ta position", bundle: .main)
    }
    static var deniedMessage: String {
        String(localized: "locationMap.share.denied.message", defaultValue: "Tu peux l'autoriser dans les réglages de ton téléphone.", bundle: .main)
    }
    static var deniedMessageOrMap: String {
        String(localized: "locationMap.share.denied.messageOrMap",
               defaultValue: "Tu peux l'autoriser dans les réglages de ton téléphone, ou choisir un lieu à la main.", bundle: .main)
    }
    static var chooseOnMap: String {
        String(localized: "locationMap.share.denied.chooseOnMap", defaultValue: "Choisir sur la carte", bundle: .main)
    }
    static var pointLabel: String {
        String(localized: "locationMap.share.point.label", defaultValue: "Le lieu que tu partages", bundle: .main)
    }
    static var pointHint: String {
        String(localized: "locationMap.share.point.hint", defaultValue: "Fais glisser la carte pour placer l'épingle.", bundle: .main)
    }
    static var pointNote: String {
        String(localized: "locationMap.share.point.note", defaultValue: "C'est ce lieu qui sera partagé, pas ta position.", bundle: .main)
    }
    static func pointMove(_ direction: ShareMyLocationPoint.Direction) -> String {
        switch direction {
        case .north: return String(localized: "locationMap.share.point.north", defaultValue: "Vers le nord", bundle: .main)
        case .south: return String(localized: "locationMap.share.point.south", defaultValue: "Vers le sud", bundle: .main)
        case .east: return String(localized: "locationMap.share.point.east", defaultValue: "Vers l'est", bundle: .main)
        case .west: return String(localized: "locationMap.share.point.west", defaultValue: "Vers l'ouest", bundle: .main)
        }
    }
    static var openSettings: String {
        String(localized: "locationMap.share.denied.settings", defaultValue: "Ouvrir les réglages", bundle: .main)
    }
    static var precisionTitle: String { String(localized: "locationMap.share.precision", defaultValue: "Précision", bundle: .main) }
    static var city: String { String(localized: "locationMap.share.city", defaultValue: "Ville", bundle: .main) }
    static var neighborhood: String { String(localized: "locationMap.share.neighborhood", defaultValue: "Quartier", bundle: .main) }
    static var exact: String { String(localized: "locationMap.share.exact", defaultValue: "Exact", bundle: .main) }
    static var footnote: String {
        String(localized: "locationMap.share.footnote", defaultValue: "Arrête quand tu veux. Ta dernière position reste 7 jours sur leur carte.", bundle: .main)
    }

    static var settingsTitle: String {
        String(localized: "locationMap.share.settings", defaultValue: "Réglages du partage", bundle: .main)
    }

    /// La capsule de la barre (#24829) : « Quartier · Prévenus · Batterie ».
    static func summary(_ parts: [ShareMyLocationSettingsSummary.Part]) -> String {
        parts.map { part in
            switch part {
            case .precision(let precision): return LocationMapCopy.precisionWord(precision)
            case .notify: return String(localized: "locationMap.share.summary.notify", defaultValue: "Prévenus", bundle: .main)
            case .battery: return String(localized: "locationMap.share.summary.battery", defaultValue: "Batterie", bundle: .main)
            }
        }
        .joined(separator: " · ")
    }

    /// « Partager », et le nombre de personnes cochées quand la feuille en liste plusieurs.
    static func send(count: Int) -> String {
        guard count > 0 else { return String(localized: "locationMap.share.send", defaultValue: "Partager", bundle: .main) }
        return String(format: String(localized: "locationMap.share.sendCount", defaultValue: "Partager · %lld", bundle: .main), count)
    }

    static var battery: String {
        String(localized: "locationMap.share.battery", defaultValue: "Partager aussi ma batterie", bundle: .main)
    }
    static var batteryDetail: String {
        String(localized: "locationMap.share.battery.detail", defaultValue: "Ton niveau de batterie part avec ta position et s'arrête avec le partage.", bundle: .main)
    }
    static var optionsUnavailable: String {
        String(localized: "locationMap.share.optionsUnavailable",
               defaultValue: "Ta position est partagée, mais personne n'a été prévenu et ta batterie reste privée.", bundle: .main)
    }

    static func notify(names: [String]) -> String {
        guard names.count == 1, let name = names.first else {
            return String(localized: "locationMap.share.notify.many", defaultValue: "Les prévenir", bundle: .main)
        }
        return String(format: String(localized: "locationMap.share.notify", defaultValue: "Prévenir %@", bundle: .main), name)
    }

    static func notifyDetail(count: Int) -> String {
        guard count == 1 else {
            return String(localized: "locationMap.share.notify.detail.many",
                          defaultValue: "Chacun reçoit une notification au début du partage, pas à chaque déplacement.", bundle: .main)
        }
        return String(localized: "locationMap.share.notify.detail",
                      defaultValue: "Il reçoit une notification au début du partage, pas à chaque déplacement.", bundle: .main)
    }

    static func shareFor(_ term: SharedLocationShareTerm) -> String {
        switch term {
        case .bounded(.oneHour): return String(localized: "locationMap.share.forOneHour", defaultValue: "Partager pendant 1 heure", bundle: .main)
        case .bounded(.eightHours): return String(localized: "locationMap.share.forEightHours", defaultValue: "Partager pendant 8 heures", bundle: .main)
        case .untilStopped:
            return String(localized: "locationMap.share.forUntilStopped", defaultValue: "Partager jusqu'à ce que j'arrête", bundle: .main)
        }
    }

    static func visibleWithin(names: [String], meters: Double, locale: Locale) -> String {
        let radius = LocationMapCopy.distance(meters, locale: locale)
        guard names.count == 1, let name = names.first else {
            return String(format: String(localized: "locationMap.share.visibleWithin.many", defaultValue: "On te verra dans un rayon d'environ %@", bundle: .main), radius)
        }
        return String(format: String(localized: "locationMap.share.visibleWithin", defaultValue: "%1$@ te verra dans un rayon d'environ %2$@", bundle: .main), name, radius)
    }
}
