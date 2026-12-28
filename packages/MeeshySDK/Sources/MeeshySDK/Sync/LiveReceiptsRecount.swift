import Combine

/// Les faits qui changent les compteurs d'accusé d'un fil sans qu'aucun `read-status:updated` ne parte (#26651) : mes
/// réglages de confidentialité, changés ici ou sur un autre de mes appareils, et l'effectif d'une conversation. Même liste
/// que `live-receipts-binding.ts` (web).
///
/// Sans file d'attente : une lecture qui part juste après l'annonce doit déjà savoir qu'elle se fait en entier.
enum LiveReceiptsRecount {
    static func relays(from socket: any MessageSocketProviding, into receipts: LiveReceiptsContinuity) -> [AnyCancellable] {
        let settings = socket.userPreferencesUpdated
            .filter { $0.category == "privacy" }
            .sink { _ in receipts.recounted() }
        let members: [AnyPublisher<String, Never>] = [
            socket.participantJoined.map(\.conversationId).eraseToAnyPublisher(),
            socket.participantSelfLeft.map(\.conversationId).eraseToAnyPublisher(),
            socket.participantBanned.map(\.conversationId).eraseToAnyPublisher(),
            socket.participantUnbanned.map(\.conversationId).eraseToAnyPublisher()
        ]
        return [settings] + members.map { changes in changes.sink { receipts.missedReceipts(in: $0) } }
    }
}
