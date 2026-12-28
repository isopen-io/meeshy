import Foundation

extension ReadStatusReceipt {
    /// Ce qu'un AUTRE que moi vient d'acquitter (#26651). `nil` pour mes propres accusés, dont le rejeu que la passerelle
    /// m'adresse à chaque entrée dans une salle.
    enum PeerAct: Hashable, Sendable {
        case received
        case read

        init?(_ event: ReadStatusUpdateEvent, me: String) {
            guard (event.userId ?? event.participantId) != me else { return nil }
            self = event.type == "read" ? .read : .received
        }
    }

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

    /// Une page laisse-t-elle un message avec moins de remises ou de lectures que l'appareil n'en tenait (#26651) ? Partie avant
    /// un accusé, elle vient d'effacer la coche qu'il a posée.
    static func lowers(_ held: (delivered: Int, read: Int), to next: (delivered: Int, read: Int)) -> Bool {
        next.delivered < held.delivered || next.read < held.read
    }

    /// La même question pour un fil gardé en mémoire.
    public static func lowersReceipts(of held: [MeeshyMessage], with page: [MeeshyMessage]) -> Bool {
        let counted = Dictionary(held.map { ($0.id, ($0.deliveredCount, $0.readCount)) }, uniquingKeysWith: { _, last in last })
        return page.contains { message in
            counted[message.id].map { lowers($0, to: (message.deliveredCount, message.readCount)) } ?? false
        }
    }

    /// Ce résumé laisse-t-il derrière lui un de MES messages dont l'accusé n'est pas arrivé (#26651) ?
    ///
    /// Un lecteur qui ne déclare pas ce qu'il a lu fait partir un seul résumé, celui du dernier message : qui a lu
    /// celui-ci a pourtant lu ceux d'avant. L'écart dit que leurs accusés ne sont pas arrivés, et que le fil se relit une
    /// fois en entier. Un message du pair compte MA lecture, que les miens ne comptent pas : d'où l'unité d'écart admise.
    ///
    /// Un compte ne dit pas QUI a acquitté : en groupe, « lu par un » sur mes deux derniers messages peut nommer deux
    /// personnes. Celui qui acquitte a lu ou reçu tout ce qui précède : mon message d'avant doit donc compter tout le
    /// monde, ou ce pair (`peerCountedUpTo`, la date du dernier message où ses accusés l'ont compté).
    static func leavesOlderBehind(
        _ summary: ReadStatusSummary, by act: PeerAct? = nil, peerCountedUpTo: Date? = nil, in messages: [MeeshyMessage]
    ) -> Bool {
        guard summary.totalMembers > 0 else { return false }
        let described = described(by: summary, in: messages)
        guard let mineBefore = latestMine(before: described, in: messages) else { return false }
        let mayCountMe = described?.isMe == true ? 0 : 1
        let isOutnumbered = mineBefore.readCount < max(summary.readCount - mayCountMe, act == .read ? 1 : 0)
            || mineBefore.deliveredCount < max(summary.deliveredCount - mayCountMe, act == nil ? 0 : 1)
        guard !isOutnumbered, let act else { return isOutnumbered }
        let countsEveryone = mineBefore.deliveredCount >= summary.totalMembers
            && (act == .received || mineBefore.readCount >= summary.totalMembers)
        let countsThisPeer = peerCountedUpTo.map { $0 >= mineBefore.createdAt } ?? false
        return !countsEveryone && !countsThisPeer
    }

    /// La date du message que ce pair vient d'atteindre, si son compte le prouve en montant (`last` : le dernier résumé entendu
    /// de ce message, le mien compris). Qui n'a lu qu'une partie du fil fait nommer le dernier message sans y être compté.
    static func reach(
        of summary: ReadStatusSummary, by act: PeerAct, since last: ReadStatusSummary?, in messages: [MeeshyMessage]
    ) -> Date? {
        guard summary.totalMembers > 0, let described = described(by: summary, in: messages) else { return nil }
        let heard = last?.messageId == described.id ? last : nil
        let isCounted = switch act {
        case .received: summary.deliveredCount > max(described.deliveredCount, heard?.deliveredCount ?? 0)
        case .read: summary.readCount > max(described.readCount, heard?.readCount ?? 0)
        }
        return isCounted ? described.createdAt : nil
    }

    private static func described(by summary: ReadStatusSummary, in messages: [MeeshyMessage]) -> MeeshyMessage? {
        guard let id = summary.messageId else { return latestSettled(in: messages) }
        return messages.first { $0.id == id }
    }

    private static func latestMine(before described: MeeshyMessage?, in messages: [MeeshyMessage]) -> MeeshyMessage? {
        let horizon = described?.createdAt ?? .distantFuture
        return messages
            .filter { $0.isMe && $0.deletedAt == nil && !inFlight.contains($0.deliveryStatus) }
            .filter { $0.id != described?.id && $0.createdAt <= horizon }
            .max { $0.createdAt < $1.createdAt }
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
