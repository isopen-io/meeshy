import Foundation

extension ReadStatusReceipt {
    /// Un envoi encore en vol n'a ni accusé ni id serveur : aucun résumé ne le décrit.
    static let inFlight: Set<MeeshyMessage.DeliveryStatus> = [.sending, .invisible, .clock, .slow, .failed]

    /// Pose un résumé d'accusé sur le SEUL message qu'il décrit — celui qu'il
    /// nomme, sinon le dernier message acquitté du fil (passerelle d'avant
    /// #7433) — et seulement si ce message est le mien. Compteurs fusionnés
    /// sans recul, coche dérivée des compteurs (tout-ou-rien en groupe) et
    /// jamais rétrogradée. Pure + testable.
    static func applied(_ summary: ReadStatusSummary, to messages: [MeeshyMessage]) -> [MeeshyMessage] {
        guard let targetId = describedMessageId(of: summary, latestMessageId: latestSettled(in: messages)?.id),
              let index = messages.firstIndex(where: { $0.id == targetId }),
              messages[index].isMe
        else { return messages }
        let target = messages[index]
        let current = Counters(
            deliveredCount: target.deliveredCount,
            readCount: target.readCount,
            recipientCount: target.recipientCount,
            readByAllAt: target.readByAllAt
        )
        let next = merged(current, with: summary)
        guard next != current else { return messages }
        var updated = messages
        updated[index].deliveredCount = next.deliveredCount
        updated[index].readCount = next.readCount
        updated[index].recipientCount = next.recipientCount
        updated[index].readByAllAt = next.readByAllAt
        let derived = DeliveryStatusResolver.fromCounts(
            deliveredCount: next.deliveredCount,
            readCount: next.readCount,
            recipientCount: next.recipientCount
        )
        if derived.isBetterThan(target.deliveryStatus) {
            updated[index].deliveryStatus = derived
        }
        return updated
    }

    /// Ce résumé compte-t-il plus de monde que MON message d'avant (#26651) ?
    ///
    /// Un lecteur qui ne déclare pas ce qu'il a lu fait partir un seul résumé, celui du dernier message : qui a lu
    /// celui-ci a pourtant lu ceux d'avant. L'écart dit que leurs accusés ne sont pas arrivés, et que le fil se relit une
    /// fois en entier. Un message du pair compte MA lecture, que les miens ne comptent pas : d'où l'unité d'écart admise.
    static func leavesOlderBehind(_ summary: ReadStatusSummary, in messages: [MeeshyMessage]) -> Bool {
        guard summary.totalMembers > 0 else { return false }
        let described = summary.messageId == nil
            ? latestSettled(in: messages)
            : messages.first { $0.id == summary.messageId }
        let horizon = described?.createdAt ?? .distantFuture
        let mineBefore = messages
            .filter { $0.isMe && $0.deletedAt == nil && !inFlight.contains($0.deliveryStatus) }
            .filter { $0.id != described?.id && $0.createdAt <= horizon }
            .max { $0.createdAt < $1.createdAt }
        guard let mineBefore else { return false }
        let mayCountMe = described?.isMe == true ? 0 : 1
        return mineBefore.readCount < summary.readCount - mayCountMe
            || mineBefore.deliveredCount < summary.deliveredCount - mayCountMe
    }

    private static func latestSettled(in messages: [MeeshyMessage]) -> MeeshyMessage? {
        messages
            .filter { !inFlight.contains($0.deliveryStatus) }
            .max { $0.createdAt < $1.createdAt }
    }
}

extension MeeshyMessage {
    /// Ce message sous les accusés que l'appareil tient déjà : la page qui l'a rendu ne dit rien d'eux
    /// (`APIMessage.receiptsAreLocal`). Un envoi encore en vol n'en tient aucun.
    public func keepingReceipts(of held: MeeshyMessage) -> MeeshyMessage {
        guard !ReadStatusReceipt.inFlight.contains(held.deliveryStatus) else { return self }
        var kept = self
        kept.deliveryStatus = held.deliveryStatus
        kept.deliveredCount = held.deliveredCount
        kept.readCount = held.readCount
        kept.recipientCount = held.recipientCount
        kept.deliveredToAllAt = held.deliveredToAllAt
        kept.readByAllAt = held.readByAllAt
        return kept
    }
}
