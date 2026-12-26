import Foundation
import MeeshySDK

/// Les mots de l'agent Meeshy dans les Réglages (#24284). Une seule source pour les langues de l'app : le catalogue.
/// L'agent se dit toujours intelligence artificielle, et chaque phrase dit ce qui se passe vraiment, échec compris.
nonisolated enum AgentWording {
    static let iconName = "sparkles"

    // MARK: - La rangée et l'écran

    static var title: String {
        String(localized: "agent.title", defaultValue: "Agent Meeshy", bundle: .main)
    }

    static var rowHint: String {
        String(localized: "agent.row.hint", defaultValue: "Activer, régler ou couper l'agent", bundle: .main)
    }

    static var intro: String {
        String(localized: "agent.intro", defaultValue: "Une intelligence artificielle à qui écrire en privé. Elle ne lit que votre conversation.", bundle: .main)
    }

    static var switchTitle: String {
        String(localized: "agent.switch.title", defaultValue: "Activer l'agent", bundle: .main)
    }

    static var switchOn: String {
        String(localized: "agent.switch.on", defaultValue: "Activé", bundle: .main)
    }

    static var switchOff: String {
        String(localized: "agent.switch.off", defaultValue: "Coupé : rien ne part vers l'IA", bundle: .main)
    }

    static var notOpenYet: String {
        String(localized: "agent.unavailable.off", defaultValue: "L'agent n'est pas disponible pour le moment. Reviens un peu plus tard.", bundle: .main)
    }

    static var downWhileOn: String {
        String(localized: "agent.unavailable.on", defaultValue: "L'agent ne peut pas répondre en ce moment. Il reste activé.", bundle: .main)
    }

    static var write: String {
        String(localized: "agent.write", defaultValue: "Écrire à l'agent", bundle: .main)
    }

    static var loadFailed: String {
        String(localized: "agent.load.failed", defaultValue: "Impossible de lire l'état de l'agent.", bundle: .main)
    }

    static var retry: String {
        String(localized: "agent.load.retry", defaultValue: "Réessayer", bundle: .main)
    }

    /// « Questions restantes aujourd'hui : 12 sur 30 ».
    static func quota(_ quota: AgentQuota) -> String {
        String(format: String(localized: "agent.quota", defaultValue: "Questions restantes aujourd'hui : %lld sur %lld", bundle: .main),
               quota.remaining, quota.limit)
    }

    // MARK: - Sa façon de répondre

    static var styleSection: String {
        String(localized: "agent.style.section", defaultValue: "Sa façon de répondre", bundle: .main)
    }

    static var toneTitle: String {
        String(localized: "agent.tone.title", defaultValue: "Ton", bundle: .main)
    }

    static var lengthTitle: String {
        String(localized: "agent.length.title", defaultValue: "Longueur", bundle: .main)
    }

    static var languageTitle: String {
        String(localized: "agent.language.title", defaultValue: "Langue", bundle: .main)
    }

    static var languageOfMessage: String {
        String(localized: "agent.language.message", defaultValue: "Celle de mon message", bundle: .main)
    }

    // MARK: - Les sujets

    static var interestsTitle: String {
        String(localized: "agent.interests.title", defaultValue: "Ce qui m'intéresse", bundle: .main)
    }

    static var interestsPlaceholder: String {
        String(localized: "agent.interests.placeholder", defaultValue: "Cuisine, football, voyages…", bundle: .main)
    }

    static var avoidTitle: String {
        String(localized: "agent.avoid.title", defaultValue: "Sujets à éviter", bundle: .main)
    }

    static var avoidPlaceholder: String {
        String(localized: "agent.avoid.placeholder", defaultValue: "Un sujet dont il ne parlera pas", bundle: .main)
    }

    static var addTopic: String {
        String(localized: "agent.topic.add", defaultValue: "Ajouter le sujet", bundle: .main)
    }

    static var topicLimits: String {
        String(localized: "agent.topic.limits", defaultValue: "Dix sujets au plus, de 60 caractères chacun, sans doublon.", bundle: .main)
    }

    /// « Retirer cuisine ».
    static func removeTopic(_ topic: String) -> String {
        String(format: String(localized: "agent.topic.remove", defaultValue: "Retirer %@", bundle: .main), topic)
    }

    // MARK: - Ce qui part, et l'accord

    static var dataSection: String {
        String(localized: "agent.data.section", defaultValue: "Ce qui part, et vers qui", bundle: .main)
    }

    static func dataSent(to provider: String?) -> String {
        String(format: String(localized: "agent.data.sent", defaultValue: "Quand tu écris à l'agent, tes messages de cette conversation et tes réglages sont envoyés à %@, qui prépare la réponse.", bundle: .main),
               providerName(provider))
    }

    static var dataMasked: String {
        String(localized: "agent.data.masked", defaultValue: "Avant l'envoi, Meeshy retire les noms, numéros, adresses e-mail et liens qu'il reconnaît.", bundle: .main)
    }

    static var dataOnlyThis: String {
        String(localized: "agent.data.only", defaultValue: "L'agent ne lit aucune autre conversation, ni tes photos, ni tes vocaux.", bundle: .main)
    }

    static var dataMistakes: String {
        String(localized: "agent.data.mistakes", defaultValue: "C'est une intelligence artificielle : elle peut se tromper.", bundle: .main)
    }

    static var dataWithdraw: String {
        String(localized: "agent.data.withdraw", defaultValue: "Tu peux le couper ici à tout moment, et effacer votre échange.", bundle: .main)
    }

    static var providerUnknown: String {
        String(localized: "agent.provider.unknown", defaultValue: "un prestataire d'intelligence artificielle", bundle: .main)
    }

    static var consentTitle: String {
        String(localized: "agent.consent.title", defaultValue: "Activer l'agent Meeshy ?", bundle: .main)
    }

    static var consentAccept: String {
        String(localized: "agent.consent.accept", defaultValue: "J'accepte et j'active", bundle: .main)
    }

    static var consentCancel: String {
        String(localized: "agent.consent.cancel", defaultValue: "Pas maintenant", bundle: .main)
    }

    // MARK: - L'étiquette d'un message

    static var generated: String {
        String(localized: "agent.message.generated", defaultValue: "Généré par IA", bundle: .main)
    }

    // MARK: - Oublier

    static var forget: String {
        String(localized: "agent.forget.action", defaultValue: "Oublier notre échange", bundle: .main)
    }

    static var forgetTitle: String {
        String(localized: "agent.forget.title", defaultValue: "Oublier votre échange ?", bundle: .main)
    }

    static var forgetMessage: String {
        String(localized: "agent.forget.message", defaultValue: "La conversation avec l'agent est supprimée partout, pour toi comme pour lui. C'est définitif. L'agent reste activé et garde tes réglages.", bundle: .main)
    }

    static var forgetConfirm: String {
        String(localized: "agent.forget.confirm", defaultValue: "Tout oublier", bundle: .main)
    }

    static var forgetCancel: String {
        String(localized: "agent.forget.cancel", defaultValue: "Annuler", bundle: .main)
    }

    static var forgotten: String {
        String(localized: "agent.forget.done", defaultValue: "Votre échange est oublié.", bundle: .main)
    }

    // MARK: - Quand un geste n'aboutit pas

    static var offline: String {
        String(localized: "agent.error.offline", defaultValue: "Hors ligne : réessaie une fois connecté.", bundle: .main)
    }

    static var notActivated: String {
        String(localized: "agent.error.notActivated", defaultValue: "L'agent ne peut pas répondre en ce moment. Rien n'a été activé.", bundle: .main)
    }

    static var notTurnedOff: String {
        String(localized: "agent.error.notTurnedOff", defaultValue: "L'agent n'a pas pu être coupé. Réessaie.", bundle: .main)
    }

    static var notForgotten: String {
        String(localized: "agent.error.notForgotten", defaultValue: "Votre échange n'a pas pu être effacé. Réessaie.", bundle: .main)
    }

    static var policyChanged: String {
        String(localized: "agent.error.policyChanged", defaultValue: "Le texte d'accord a changé. Relis-le avant d'activer l'agent.", bundle: .main)
    }

    static var busy: String {
        String(localized: "agent.error.busy", defaultValue: "Un autre geste est en cours. Réessaie dans un instant.", bundle: .main)
    }

    static var tooManyRequests: String {
        String(localized: "agent.error.tooMany", defaultValue: "Trop de changements d'affilée. Réessaie un peu plus tard.", bundle: .main)
    }

    static var notSaved: String {
        String(localized: "agent.error.notSaved", defaultValue: "Ce changement n'a pas pu être enregistré. Réessaie.", bundle: .main)
    }

    static func tone(_ tone: AgentTone) -> String {
        switch tone {
        case .friendly: return String(localized: "agent.tone.friendly", defaultValue: "Chaleureux", bundle: .main)
        case .direct: return String(localized: "agent.tone.direct", defaultValue: "Direct", bundle: .main)
        case .funny: return String(localized: "agent.tone.funny", defaultValue: "Drôle", bundle: .main)
        case .calm: return String(localized: "agent.tone.calm", defaultValue: "Posé", bundle: .main)
        }
    }

    static func length(_ length: AgentReplyLength) -> String {
        switch length {
        case .short: return String(localized: "agent.length.short", defaultValue: "Courte", bundle: .main)
        case .medium: return String(localized: "agent.length.medium", defaultValue: "Moyenne", bundle: .main)
        case .long: return String(localized: "agent.length.long", defaultValue: "Longue", bundle: .main)
        }
    }

    /// Le nom du sous-traitant tel qu'il s'écrit ; un nom que cette version ne connaît pas se lit tel quel.
    static func providerName(_ provider: String?) -> String {
        switch provider {
        case nil, "": return providerUnknown
        case "anthropic": return "Anthropic"
        case "openai": return "OpenAI"
        case .some(let other): return other
        }
    }

    /// Ce que dit un geste que la passerelle n'a pas accepté.
    static func refusal(_ outcome: AgentGestureOutcome) -> String {
        switch outcome {
        case .policyChanged: return policyChanged
        case .unavailable: return notActivated
        case .busy: return busy
        case .tooManyRequests: return tooManyRequests
        case .saved, .failed: return notSaved
        }
    }
}
