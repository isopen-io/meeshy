import Foundation
import MeeshySDK

/// **Ce que montre la feuille « Partager ma position »** (#24829), en valeurs : une seule zone défile — la liste des
/// personnes, ou la personne seule — et la barre d'action (durée, réglages, « Partager ») reste en bas, visible quelle
/// que soit la longueur de la liste. Le partage en cours et la position refusée n'ont pas de barre : leur geste est dans
/// leur bloc.
nonisolated enum ShareMyLocationSheetLayout: Equatable, Sendable {
    /// Je partage déjà avec cette personne : « Arrêter » est le seul geste.
    case sharing
    /// Le téléphone refuse la position : le bloc d'état, et ses deux issues.
    case denied
    /// Le formulaire : la liste à cocher (plusieurs personnes) ou la personne seule, sous la barre d'action.
    case form(listsPeople: Bool)

    static func of(recipientCount: Int, isSharing: Bool, isDenied: Bool, choosingPoint: Bool) -> ShareMyLocationSheetLayout {
        if isSharing { return .sharing }
        if isDenied && !choosingPoint { return .denied }
        return .form(listsPeople: recipientCount > 1)
    }

    var pinsActionBar: Bool {
        guard case .form = self else { return false }
        return true
    }

    /// « Me voient » n'envoie rien : la barre d'action ne reste que sous « Tous » (#24948). La personne seule n'a pas
    /// d'onglets.
    func pinsActionBar(on tab: ShareMyLocationTab) -> Bool {
        guard case .form(let listsPeople) = self else { return false }
        return !listsPeople || tab == .all
    }
}

/// **Le résumé des réglages**, sur la capsule de la barre : la précision toujours, puis ce qui est ACTIVÉ parmi les
/// options — une option coupée ne se dit pas, et les options ne se disent pas du tout quand la passerelle ne les sert pas.
nonisolated enum ShareMyLocationSettingsSummary {
    enum Part: Equatable, Sendable {
        case precision(SharedLocationPrecision)
        case notify
        case battery
    }

    static func parts(precision: SharedLocationPrecision, notify: Bool, battery: Bool, offersOptions: Bool) -> [Part] {
        let options: [Part] = offersOptions ? [notify ? .notify : nil, battery ? .battery : nil].compactMap { $0 } : []
        return [.precision(precision)] + options
    }
}

/// **Les durées de la barre** : 1 h, 8 h, puis « jusqu'à ce que j'arrête », verrouillée tant que la règle du Sang ne
/// l'ouvre pas (`ShareMyLocationTermRule`). Le titre d'une durée bornée vient du formateur de l'appareil : aucune unité
/// n'est écrite dans le catalogue.
nonisolated enum ShareMyLocationDurationChips {
    static let terms: [SharedLocationShareTerm] = [.bounded(.oneHour), .bounded(.eightHours), .untilStopped]

    static func isEnabled(_ term: SharedLocationShareTerm, opensUntilStopped: Bool) -> Bool {
        term != .untilStopped || opensUntilStopped
    }

    static func title(of term: SharedLocationShareTerm, locale: Locale) -> String {
        guard case .bounded(let duration) = term else { return "∞" }
        var calendar = Calendar(identifier: .gregorian)
        calendar.locale = locale
        let formatter = DateComponentsFormatter()
        formatter.calendar = calendar
        formatter.unitsStyle = .abbreviated
        formatter.allowedUnits = [.hour]
        return formatter.string(from: duration.interval) ?? String(duration.rawValue / 60)
    }
}
