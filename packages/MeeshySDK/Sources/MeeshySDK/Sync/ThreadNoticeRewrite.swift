import Foundation

/// **Une ligne système que le serveur réécrit** (#26333) : une trace qui se
/// répète, une durée de vie ou un fond réglés deux fois de suite gardent leur
/// identifiant, leur place et leur heure. `message:edited` sert alors la ligne
/// ENTIÈRE : elle prend la place de la mienne, phrase, décompte et durée de vie
/// compris, et ne se dit jamais « modifiée ».
struct ThreadNoticeRewrite {
    private let engine: ConversationSyncEngine

    init(engine: ConversationSyncEngine) {
        self.engine = engine
    }

    /// Conversation ouverte ou fermée : le cache, puis la base du compte.
    func apply(_ served: APIMessage, as line: MeeshyMessage, for userId: String) async {
        await engine.cache.messages.upsertPatch(for: line.conversationId, itemId: line.id) { held in
            held = line.adoptingLifetime(over: held)
        }
        await ConversationSyncEngine.$syncOwner.withValue(userId) {
            await engine.apiMessagePersistor?([served])
        }
    }

    /// Ce que le cache d'un fil devient quand `message:new` arrive. Un message
    /// déjà là n'entre pas deux fois ; un avis resservi prend sa place.
    static func admitting(
        _ message: MeeshyMessage, into held: [MeeshyMessage], limit: Int = CachePolicy.messages.maxItemCount ?? Int.max
    ) -> [MeeshyMessage] {
        guard let index = held.firstIndex(where: { $0.id == message.id }) else {
            return Array((held + [message]).suffix(limit))
        }
        guard message.threadNotice != nil else { return held }
        var next = held
        next[index] = message.adoptingLifetime(over: held[index])
        return next
    }
}
