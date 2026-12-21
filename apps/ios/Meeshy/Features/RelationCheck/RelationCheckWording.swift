import Foundation
import MeeshySDK

/// Les mots de « Tu vas bien ? » et « Dispo pour un appel ? » (#25269). Une seule source pour les sept langues : le
/// catalogue.
nonisolated enum RelationCheckWording {
    static func menuTitle(_ kind: RelationCheckKind) -> String {
        switch kind {
        case .wellbeing:
            return String(localized: "relation.check.wellbeing.action", defaultValue: "Tu vas bien ?", bundle: .main)
        case .call:
            return String(localized: "relation.check.call.action", defaultValue: "Dispo pour un appel ?", bundle: .main)
        }
    }
    static var requested: String {
        String(localized: "relation.check.requested", defaultValue: "Demande envoyée", bundle: .main)
    }
    static var tooSoon: String {
        String(localized: "relation.check.tooSoon", defaultValue: "Déjà demandé il y a moins de 10 minutes", bundle: .main)
    }
    static var forbidden: String {
        String(localized: "relation.check.forbidden", defaultValue: "Demande impossible avec cette personne", bundle: .main)
    }
    static var unavailable: String {
        String(localized: "relation.check.unavailable", defaultValue: "Demande indisponible pour le moment", bundle: .main)
    }
    static var offline: String {
        String(localized: "relation.check.offline", defaultValue: "Hors ligne : réessaie au retour du réseau", bundle: .main)
    }
    static var failed: String {
        String(localized: "relation.check.failed", defaultValue: "Demande non envoyée, réessaie", bundle: .main)
    }
    static func answerLabel(_ answer: RelationCheckAnswer, bundle: Bundle = .main) -> String {
        switch answer {
        case .fine:
            return String(localized: "relation.check.answer.fine", defaultValue: "Je vais bien", bundle: bundle)
        case .available:
            return String(localized: "relation.check.answer.available", defaultValue: "Oui, dispo", bundle: bundle)
        case .notNow:
            return String(localized: "relation.check.answer.notNow", defaultValue: "Pas maintenant", bundle: bundle)
        }
    }
    static func callBackLabel(bundle: Bundle = .main) -> String {
        String(localized: "relation.check.answer.callBack", defaultValue: "Appeler", bundle: bundle)
    }
}
