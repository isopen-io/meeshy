import Foundation

/// **Un message au bout de sa durée de vie quitte aussi les caches du moteur**
/// (#26334) : le fil gardé, les traductions, l'index des médias, et la ligne de
/// liste, qui reprend le message d'avant sans rien en dire.
public struct DepartedMessageCaches: Sendable {
    private let engine: ConversationSyncEngine

    public init(engine: ConversationSyncEngine = .shared) {
        self.engine = engine
    }

    /// Ce qui vient de partir, à l'échéance ou annoncé (`MessageLifetimeStore`).
    public func withdraw(_ departed: [DepartedMessage]) async {
        let left = departed.idsByConversation
        for (conversationId, messageIds) in left { await forget(messageIds, in: conversationId) }
        await revertListRows(showing: left)
    }

    /// Un message annoncé expiré part-il sans trace ? Celui que la page ne tient
    /// pas se juge sur les citations qui le visent : une seule qui se déclare de
    /// flamme, et c'en était une.
    public static func endsSilently(
        _ messageId: String, in held: [MeeshyMessage], ledger: EphemeralReceiptRecording = EphemeralReceiptLedger.shared, at now: Date
    ) -> Bool {
        guard let message = held.first(where: { $0.id == messageId }) else {
            return !held.contains { $0.replyTo?.messageId == messageId && $0.replyTo?.declaresEphemeralQuote == true }
        }
        return message.endsSilentlyWhenAnnounced(in: QuoteCascade.MessageThread(held, ledger: ledger, now: now), at: now)
    }

    private func forget(_ messageIds: Set<String>, in conversationId: String) async {
        await engine.cache.messages.update(for: conversationId) { Self.without(messageIds, in: $0) }
        for messageId in messageIds {
            await engine.cache.invalidateTranslations(for: messageId)
            await engine.cache.dropFromConversationMedia(conversationId: conversationId, messageId: messageId)
        }
        engine._messagesDidChange.send(conversationId)
    }

    /// Une ligne que le cache sait remplir reprend le message d'avant tout de
    /// suite. Les autres se vident d'abord : la relecture au serveur peut
    /// attendre longtemps, le texte parti ne l'attend pas.
    private func revertListRows(showing left: [String: Set<String>]) async {
        var emptied: [String: String] = [:]
        for row in await engine.cache.conversations.load(for: "list").snapshot() ?? [] {
            guard let last = row.lastMessageId, left[row.id]?.contains(last) == true else { continue }
            let held = await engine.cache.messages.load(for: row.id).snapshot() ?? []
            if ConversationSyncEngine.mostRecentSurvivor(in: held, excluding: last) == nil {
                emptied[row.id] = last
            } else {
                await engine.recomputeLastMessagePreviewAfterDeletion(conversationId: row.id, deletedMessageId: last)
            }
        }
        guard !emptied.isEmpty else { return }
        let blanked = emptied
        await engine.cache.conversations.update(for: "list") { Self.blanking(blanked, in: $0) }
        engine._conversationsDidChange.send()
        for (conversationId, last) in emptied {
            await engine.recomputeLastMessagePreviewAfterDeletion(conversationId: conversationId, deletedMessageId: last)
        }
    }

    /// Le fil sans ces messages. Leurs réponses restent, sans leur citation.
    public static func without(_ messageIds: Set<String>, in held: [MeeshyMessage]) -> [MeeshyMessage] {
        held.filter { !messageIds.contains($0.id) }.map { message in
            guard let quoted = message.replyTo, !quoted.isStoryReply, messageIds.contains(quoted.messageId) else { return message }
            var reply = message
            reply.replyTo = nil
            return reply
        }
    }

    /// Les lignes vidées gardent l'identifiant de leur dernier message : c'est
    /// lui que la relecture au serveur remplace.
    static func blanking(_ emptied: [String: String], in rows: [MeeshyConversation]) -> [MeeshyConversation] {
        rows.map { row in
            guard let last = emptied[row.id], row.lastMessageId == last else { return row }
            var blank = row
            blank.clearLastMessage()
            blank.lastMessageId = last
            return blank
        }
    }
}
