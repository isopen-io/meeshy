import Foundation

/// **Les fenêtres de messages dont la socket tient les accusés (`live-receipts`, #19049, #26651).**
///
/// Rouvrir un groupe actif retéléchargeait trente messages parce qu'un seul « lu » avait bougé. Sous la capacité, la
/// passerelle rend 304 dans ce cas, et ce 304 ne dit rien des accusés : la page gardée ici reçoit donc chaque
/// `read-status:updated`, fil ouvert ou fermé, et c'est elle, à jour, que la lecture rend.
///
/// Une page ne vaut que dans la connexion qui l'a lue entière. Toute coupure les oublie : la socket n'a pas dit ce
/// qu'elle a manqué, et la lecture suivante est entière. Miroir de `LiveReceiptsContinuity` (Android).
public final class HeldMessageWindows: Sendable {
    public static let shared = HeldMessageWindows()

    static let capacity = 32

    struct Key: Hashable, Sendable {
        let owner: String
        let conversationId: String
        let query: String

        init(owner: String, conversationId: String, queryItems: [URLQueryItem]) {
            self.owner = owner
            self.conversationId = conversationId
            self.query = queryItems.map { "\($0.name)=\($0.value ?? "")" }.joined(separator: "&")
        }
    }

    /// Une lecture commencée : la connexion sous laquelle elle est partie, et ce que la socket avait dit alors.
    struct Claim: Sendable {
        let key: Key
        let validator: String?
        fileprivate let connection: Int
        fileprivate let receiptsHeard: Int
    }

    private struct State: Sendable {
        var isLive = false
        var connection = 0
        var pages: [Key: MessagesAPIResponse] = [:]
        /// De la plus anciennement lue à la plus récente.
        var order: [Key] = []
        var receiptsHeard: [String: Int] = [:]
        /// Par page, les messages dont un accusé est arrivé depuis sa lecture.
        var receiptsSince: [Key: Set<String>] = [:]

        /// La passerelle résume parfois un lot par son seul dernier message (« remis » d'un coup, plus de 200 lus) : mes
        /// messages plus anciens gardent alors leur compte d'avant, et un 304 le figerait. La fenêtre se relit entière.
        func lacksReceipts(_ key: Key) -> Bool {
            guard let page = pages[key], let since = receiptsSince[key] else { return false }
            let marks = page.data.filter { since.contains($0.id) }
            return page.data.contains { mine in
                mine.isWritten(by: key.owner) && marks.contains { mine.trails($0, reader: key.owner) }
            }
        }
    }

    private let state = Locked(State())

    public init() {}

    /// La socket est authentifiée : elle entend désormais tous les accusés de ce compte.
    func connected() { begin(isLive: true) }

    func disconnected() { begin(isLive: false) }

    private func begin(isLive: Bool) {
        state.mutate { $0 = State(isLive: isLive, connection: $0.connection + 1) }
    }

    /// `nil` : aucune socket ne tient les accusés, la fenêtre se lit comme avant.
    func claim(_ key: Key) -> Claim? {
        state.read { state in
            guard state.isLive else { return nil }
            return Claim(
                key: key, validator: state.lacksReceipts(key) ? nil : state.pages[key]?.validator, connection: state.connection,
                receiptsHeard: state.receiptsHeard[key.conversationId, default: 0])
        }
    }

    /// Une page lue pendant qu'un accusé arrivait peut ne pas le porter : elle n'est pas gardée. Un `ETag` fort vient
    /// d'une passerelle qui ignore la capacité.
    func keep(_ page: MessagesAPIResponse, for claim: Claim) {
        state.mutate { state in
            guard state.connection == claim.connection else { return }
            state.pages[claim.key] = nil
            state.receiptsSince[claim.key] = nil
            state.order.removeAll { $0 == claim.key }
            guard state.receiptsHeard[claim.key.conversationId, default: 0] == claim.receiptsHeard,
                  page.validator?.hasPrefix("W/") == true else { return }
            state.pages[claim.key] = page
            state.order.append(claim.key)
            if state.order.count > Self.capacity {
                let oldest = state.order.removeFirst()
                state.pages[oldest] = nil
                state.receiptsSince[oldest] = nil
            }
        }
    }

    /// La page que le serveur dit inchangée, avec les accusés reçus depuis.
    func page(for claim: Claim) -> MessagesAPIResponse? {
        state.mutate { state in
            guard state.connection == claim.connection, let page = state.pages[claim.key],
                  page.validator == claim.validator else { return nil }
            state.order.removeAll { $0 == claim.key }
            state.order.append(claim.key)
            return page
        }
    }

    func heard(_ summary: ReadStatusSummary, in conversationId: String) {
        state.mutate { state in
            state.receiptsHeard[conversationId, default: 0] += 1
            for (key, page) in state.pages where key.conversationId == conversationId {
                state.pages[key] = page.replacing(data: page.data.map { $0.receiving(summary) })
                if let messageId = summary.messageId { state.receiptsSince[key, default: []].insert(messageId) }
            }
        }
    }
}

private extension APIMessage {
    func isWritten(by userId: String) -> Bool { (sender?.userId ?? senderId) == userId }

    /// Qui a reçu ou lu `later` a reçu ou lu ce message, plus ancien. Le lecteur ne compte que sur ceux des autres.
    func trails(_ later: APIMessage, reader: String) -> Bool {
        guard later.id != id, createdAt < later.createdAt else { return false }
        let own = later.isWritten(by: reader) ? 0 : 1
        return (readCount ?? 0) < (later.readCount ?? 0) - own
            || (deliveredCount ?? 0) < (later.deliveredCount ?? 0) - own
    }

    func receiving(_ summary: ReadStatusSummary) -> APIMessage {
        guard summary.totalMembers > 0, summary.messageId == id else { return self }
        let next = ReadStatusReceipt.merged(
            .init(deliveredCount: deliveredCount ?? 0, readCount: readCount ?? 0,
                  recipientCount: recipientCount ?? 0, readByAllAt: readByAllAt),
            with: summary)
        var message = self
        message.deliveredCount = next.deliveredCount
        message.readCount = next.readCount
        message.recipientCount = next.recipientCount
        message.readByAllAt = next.readByAllAt
        return message
    }
}
