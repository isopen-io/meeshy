import Foundation
import MeeshySDK

/// CE QUE L'ICÔNE DU BRING DIT DE CE QUI RESTE (#24076) : rien tant qu'il en reste plusieurs (ou sans limite) ; une
/// pastille « 1 » quand il n'en reste qu'UN ; épuisé, l'état d'indisponibilité de l'hôte. Le compte complet ne s'écrit
/// plus : il se dit (`ProfileBringWording.spokenCount`).
nonisolated enum BringRemainingBadge: Equatable, Sendable {
    case silent
    case last
    case exhausted

    static func resolve(remainingToday: Int?) -> BringRemainingBadge {
        guard let remainingToday else { return .silent }
        if remainingToday <= 0 { return .exhausted }
        return remainingToday == 1 ? .last : .silent
    }

    static func resolve(_ availability: BringAvailability?) -> BringRemainingBadge {
        guard let availability, availability.available else { return .silent }
        return resolve(remainingToday: availability.remainingToday)
    }

    /// Le chiffre de la pastille, dans les chiffres de la langue ; `nil` : aucune pastille.
    func text(locale: Locale = .current) -> String? {
        self == .last ? 1.formatted(.number.locale(locale)) : nil
    }
}
