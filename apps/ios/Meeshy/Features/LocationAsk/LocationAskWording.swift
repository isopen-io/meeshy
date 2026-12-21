import Foundation
import MeeshySDK

/// Les mots de « Tu es où ? » (#23175). Une seule source pour les sept langues : le catalogue.
nonisolated enum LocationAskWording {
    static var action: String {
        String(localized: "location.ask.action", defaultValue: "Tu es où ?", bundle: .main)
    }
    static var requested: String {
        String(localized: "location.ask.requested", defaultValue: "Demande envoyée", bundle: .main)
    }
    static var tooSoon: String {
        String(localized: "location.ask.tooSoon", defaultValue: "Déjà demandé il y a moins de 30 minutes", bundle: .main)
    }
    static var forbidden: String {
        String(localized: "location.ask.forbidden", defaultValue: "Seul un ami peut le demander", bundle: .main)
    }
    static var unavailable: String {
        String(localized: "location.ask.unavailable", defaultValue: "Demande indisponible pour le moment", bundle: .main)
    }
    static var offline: String {
        String(localized: "location.ask.offline", defaultValue: "Hors ligne : réessaie au retour du réseau", bundle: .main)
    }
    static var failed: String {
        String(localized: "location.ask.failed", defaultValue: "Demande non envoyée, réessaie", bundle: .main)
    }
    /// VoiceOver, sur la fiche d'un ami : ce que le geste déclenche chez lui.
    static func hint(name: String) -> String {
        String(format: String(localized: "a11y.location.ask.hint",
                              defaultValue: "%@ répond Oui ou Non ; seul un Oui t'envoie sa position", bundle: .main), name)
    }
    static func title(name: String) -> String {
        String(format: String(localized: "location.ask.sheet.title", defaultValue: "%@ demande où tu es", bundle: .main), name)
    }
    static var body: String {
        String(localized: "location.ask.sheet.body",
               defaultValue: "Oui : ta position exacte lui est envoyée une fois. Non : rien ne part.", bundle: .main)
    }
    static func theirPosition(name: String) -> String {
        String(format: String(localized: "location.ask.sheet.theirPosition", defaultValue: "Position de %@", bundle: .main), name)
    }
    static var close: String {
        String(localized: "location.ask.sheet.close", defaultValue: "Fermer sans répondre", bundle: .main)
    }
    static func answerLabel(_ answer: LocationAskAnswer, bundle: Bundle = .main) -> String {
        switch answer {
        case .yes: return String(localized: "location.ask.yes", defaultValue: "Oui", bundle: bundle)
        case .no: return String(localized: "location.ask.no", defaultValue: "Non", bundle: bundle)
        }
    }
    static func answered(_ answer: LocationAskAnswer, name: String) -> String {
        switch answer {
        case .yes:
            return String(format: String(localized: "location.ask.answered.yes",
                                         defaultValue: "%@ t'a envoyé sa position", bundle: .main), name)
        case .no:
            return String(format: String(localized: "location.ask.answered.no",
                                         defaultValue: "%@ n'a pas partagé sa position", bundle: .main), name)
        }
    }
    static var gone: String {
        String(localized: "location.ask.gone", defaultValue: "Cette demande n'existe plus", bundle: .main)
    }
    static var answerFailed: String {
        String(localized: "location.ask.answerFailed", defaultValue: "Réponse non envoyée, réessaie", bundle: .main)
    }
    static var locationDenied: String {
        String(localized: "location.ask.locationDenied", defaultValue: "Autorise la localisation pour répondre", bundle: .main)
    }
    static var openSettings: String {
        String(localized: "location.ask.openSettings", defaultValue: "Ouvrir les Réglages", bundle: .main)
    }
    static var noFix: String {
        String(localized: "location.ask.noFix", defaultValue: "Position introuvable, réessaie", bundle: .main)
    }

    /// Ce que l'écran dit d'une demande ; `nil` quand elle est partie (le toast de succès la dit).
    static func notice(for outcome: LocationAskOutcome) -> String? {
        switch outcome {
        case .asked: return nil
        case .tooSoon: return tooSoon
        case .forbidden: return forbidden
        case .unavailable: return unavailable
        case .offline: return offline
        case .rateLimited, .failed: return failed
        }
    }

    /// Ce que l'écran dit d'une réponse qui n'est pas partie ; `nil` quand elle l'est.
    static func notice(for reply: LocationAskReply) -> String? {
        switch reply {
        case .answered: return nil
        case .gone: return gone
        case .needsLocation: return locationDenied
        case .noFix: return noFix
        case .failed: return answerFailed
        }
    }
}

/// L'issue d'une demande dite par l'écran : « Demande envoyée », ou le refus dans les mots du menu de l'aperçu.
nonisolated struct LocationAskNote: Equatable, Sendable {
    let text: String
    let isSent: Bool

    init(text: String, isSent: Bool) {
        self.text = text
        self.isSent = isSent
    }

    init(_ outcome: LocationAskOutcome) {
        guard let refusal = LocationAskWording.notice(for: outcome) else {
            self.init(text: LocationAskWording.requested, isSent: true)
            return
        }
        self.init(text: refusal, isSent: false)
    }
}

/// Les mots de la dernière position connue.
nonisolated enum LocationKnownWording {
    static var withdraw: String {
        String(localized: "location.known.withdraw", defaultValue: "Retirer ma position", bundle: .main)
    }
    static var withdrawn: String {
        String(localized: "location.known.withdrawn", defaultValue: "Ta position est retirée", bundle: .main)
    }
    static var withdrawFailed: String {
        String(localized: "location.known.withdrawFailed", defaultValue: "Retrait impossible, réessaie", bundle: .main)
    }
    /// VoiceOver : « Dernière position connue de Mina, il y a 3 h ».
    static func spoken(name: String, age: String) -> String {
        String(format: String(localized: "location.known.spoken",
                              defaultValue: "Dernière position connue de %1$@, %2$@", bundle: .main), name, age)
    }
}
