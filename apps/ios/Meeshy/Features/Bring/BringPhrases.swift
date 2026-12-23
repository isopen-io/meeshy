import Foundation
import MeeshySDK

/// LES PHRASES PRÊTES DU BRING (#26042) : trois messages pour qui fait sonner, sept réponses pour qui reçoit. Le fil ne
/// porte qu'un identifiant : chacun lit la phrase dans SA langue. « Yo Bro », « Yo Sis » et « Yep » ne se traduisent pas.
nonisolated enum BringPhrases {

    static func text(_ message: BringMessage, bundle: Bundle = .main) -> String {
        switch message {
        case .callMe: String(localized: "bring.message.callMe", defaultValue: "Rappelle-moi", bundle: bundle)
        case .needHelp: String(localized: "bring.message.sos", defaultValue: "J’ai besoin d’aide", bundle: bundle)
        case .whereAreYou: String(localized: "bring.message.whereAreYou", defaultValue: "Où es-tu ?", bundle: bundle)
        }
    }

    static func text(_ reply: BringStopReply, bundle: Bundle = .main) -> String {
        switch reply {
        case .ok: String(localized: "bring.reply.ok", defaultValue: "Je vais bien", bundle: bundle)
        case .available: String(localized: "bring.reply.available", defaultValue: "Je suis disponible", bundle: bundle)
        case .coming: String(localized: "bring.reply.coming", defaultValue: "J’arrive", bundle: bundle)
        case .operational: String(localized: "bring.reply.operational", defaultValue: "Je suis OP", bundle: bundle)
        case .callYouBack: String(localized: "bring.reply.callYouBack", defaultValue: "Je te rappelle", bundle: bundle)
        case .fiveMinutes: String(localized: "bring.reply.fiveMinutes", defaultValue: "Donne-moi 5 minutes", bundle: bundle)
        case .notNow: String(localized: "bring.reply.notNow", defaultValue: "Pas maintenant", bundle: bundle)
        case .callMe: String(localized: "bring.reply.callMe", defaultValue: "Appelle-moi", bundle: bundle)
        case .whereAreYou: String(localized: "bring.message.whereAreYou", defaultValue: "Où es-tu ?", bundle: bundle)
        case .yoBro: "Yo Bro"
        case .yoSis: "Yo Sis"
        case .yep: "Yep"
        }
    }
}

nonisolated extension BringPhrases {
    /// Les réponses de la rangée sous la main ; le panneau, lui, les a toutes.
    static let quickReplies: [BringStopReply] = [.ok, .available, .coming, .operational, .yoBro, .yoSis, .yep]

    static func item(_ reply: BringStopReply, spansRow: Bool = false) -> BringPhraseItem {
        BringPhraseItem(id: reply.rawValue, title: text(reply), spoken: spoken(reply), symbol: symbol(reply), spansRow: spansRow)
    }

    static func symbol(_ message: BringMessage) -> String {
        switch message {
        case .callMe: "phone.fill"
        case .needHelp: "lifepreserver.fill"
        case .whereAreYou: "mappin.and.ellipse"
        }
    }

    static func symbol(_ reply: BringStopReply) -> String {
        switch reply {
        case .ok: "heart.fill"
        case .available: "bubble.left.fill"
        case .coming: "figure.run"
        case .operational: "bolt.fill"
        case .callYouBack: "phone.arrow.up.right.fill"
        case .fiveMinutes: "timer"
        case .notNow: "moon.fill"
        case .callMe: "phone.fill"
        case .whereAreYou: "mappin.and.ellipse"
        case .yoBro, .yoSis: "hand.wave.fill"
        case .yep: "hand.thumbsup.fill"
        }
    }

    /// Ce que VoiceOver dit : la phrase, l'abrégé en toutes lettres (« Je suis OP » se lit « Je suis opérationnel »).
    static func spoken(_ reply: BringStopReply, bundle: Bundle = .main) -> String {
        guard reply == .operational else { return text(reply, bundle: bundle) }
        return String(localized: "bring.reply.operational.spoken", defaultValue: "Je suis opérationnel", bundle: bundle)
    }
}

/// Les réponses du Bring sur sa bannière : l'identifiant d'action porte celui de la phrase.
nonisolated enum BringNotificationReply {
    private static let prefix = "MEESHY_ACTION_BRING_REPLY_"

    static func identifier(_ reply: BringStopReply) -> String { prefix + reply.rawValue }

    static func reply(from identifier: String) -> BringStopReply? {
        BringStopReply.allCases.first { self.identifier($0) == identifier }
    }

    /// Une action qui arrête le Bring, avec ou sans réponse : elle ne doit pas le refaire sonner.
    static func stopsTheBring(_ identifier: String) -> Bool {
        identifier == MeeshyNotificationAction.stopBring.rawValue || reply(from: identifier) != nil
    }
}

/// La notification qui rend une réponse à MON Bring (#26042) : son toucher ouvre la conversation où elle s'est inscrite.
/// Le type est celui de « Tu vas bien ? », dont la réponse ne porte aucune conversation.
nonisolated enum BringReplyOpening {
    static func conversationId(type: String?, conversationId: String?) -> String? {
        guard type == RelationCheckKind.wellbeing.answeredNotificationType, let conversationId, !conversationId.isEmpty else { return nil }
        return conversationId
    }
}
