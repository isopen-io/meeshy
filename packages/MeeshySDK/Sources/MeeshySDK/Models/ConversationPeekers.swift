import Foundation

/// Les deux délais du contrat d'épiage que tient un client (`PEEKING_TIMING`,
/// `packages/shared/types/socketio-events/peeking-event-names.ts`).
public enum ConversationPeekingTiming {
    /// L'épieur réémet `peeking:start` à ce pas.
    public static let renewal: TimeInterval = 10
    /// Un épiage dont on n'a plus de nouvelle depuis ce délai s'efface.
    public static let clientExpiry: TimeInterval = 45
}

/// Qui épie quelle conversation (#26257), tel que le serveur l'annonce par `peeking:start` / `peeking:stop` /
/// `peeking:snapshot`, sous deux règles : « est dans la conversation » l'emporte quel que soit l'ordre d'arrivée, et
/// un épiage muet s'efface.
///
/// Valeur immuable — chaque événement rend un nouvel état. L'heure de réception est la seule que le client connaisse :
/// le contrat n'en transporte aucune.
public struct ConversationPeekers: Equatable, Sendable {
    /// Par conversation, l'instant de la dernière nouvelle de chaque épieur.
    private let heardAt: [String: [String: Date]]
    /// Par conversation, qui y est — tant que nous en recevons `viewing:*`.
    private let present: [String: Set<String>]

    public init() {
        self.init(heardAt: [:], present: [:])
    }

    private init(heardAt: [String: [String: Date]], present: [String: Set<String>]) {
        self.heardAt = heardAt.filter { !$0.value.isEmpty }
        self.present = present.filter { !$0.value.isEmpty }
    }

    public func users(in conversationId: String) -> Set<String> {
        Set((heardAt[conversationId] ?? [:]).keys)
    }

    /// Ce que les vues lisent : les épieurs, sans l'heure — un renouvellement ne change donc rien pour elles.
    public var usersByConversation: [String: Set<String>] {
        heardAt.mapValues { Set($0.keys) }
    }

    /// L'instant où le premier silence efface un épieur ; `nil` : personne n'épie.
    public var nextExpiry: Date? {
        heardAt.values.flatMap(\.values).min()?.addingTimeInterval(ConversationPeekingTiming.clientExpiry)
    }

    public func applying(_ event: ConversationPeekingEvent, at now: Date) -> ConversationPeekers {
        switch event {
        case .started(let change):
            guard !isPresent(change.userId, in: change.conversationId) else { return self }
            var heard = heardAt[change.conversationId] ?? [:]
            heard[change.userId] = now
            return replacing(change.conversationId, heard: heard)
        case .stopped(let change):
            return forgetting([change.userId], in: change.conversationId)
        case .snapshot(let snapshot):
            let shown = snapshot.userIds.filter { !isPresent($0, in: snapshot.conversationId) }
            return replacing(snapshot.conversationId, heard: Dictionary(shown.map { ($0, now) }, uniquingKeysWith: { first, _ in first }))
        }
    }

    /// Ce que `viewing:*` apprend : qui y est n'épie pas. Une nouvelle session jette tout, avant les instantanés qui
    /// le reconstruisent.
    public func noting(_ event: ConversationViewingEvent) -> ConversationPeekers {
        switch event {
        case .arrived(let change), .active(let change):
            return forgetting([change.userId], in: change.conversationId)
                .settling(change.conversationId, present: presentUsers(in: change.conversationId).union([change.userId]))
        case .left(let change):
            return settling(change.conversationId, present: presentUsers(in: change.conversationId).subtracting([change.userId]))
        case .snapshot(let snapshot):
            return forgetting(Set(snapshot.userIds), in: snapshot.conversationId)
                .settling(snapshot.conversationId, present: Set(snapshot.userIds))
        case .sessionStarted:
            return ConversationPeekers()
        }
    }

    /// Nous avons quitté la room de cette conversation : `viewing:*` n'en arrive plus (#26268), `peeking:*` si. Qui y
    /// était n'est donc plus su, et ne doit plus éteindre un épiage à venir.
    public func leavingRoom(of conversationId: String) -> ConversationPeekers {
        settling(conversationId, present: [])
    }

    public func expiring(at now: Date) -> ConversationPeekers {
        let alive = heardAt.mapValues { heard in
            heard.filter { now.timeIntervalSince($0.value) < ConversationPeekingTiming.clientExpiry }
        }
        return ConversationPeekers(heardAt: alive, present: present)
    }

    private func presentUsers(in conversationId: String) -> Set<String> {
        present[conversationId] ?? []
    }

    private func isPresent(_ userId: String, in conversationId: String) -> Bool {
        presentUsers(in: conversationId).contains(userId)
    }

    private func forgetting(_ userIds: Set<String>, in conversationId: String) -> ConversationPeekers {
        guard let heard = heardAt[conversationId] else { return self }
        return replacing(conversationId, heard: heard.filter { !userIds.contains($0.key) })
    }

    private func replacing(_ conversationId: String, heard: [String: Date]) -> ConversationPeekers {
        var next = heardAt
        next[conversationId] = heard
        return ConversationPeekers(heardAt: next, present: present)
    }

    private func settling(_ conversationId: String, present users: Set<String>) -> ConversationPeekers {
        var next = present
        next[conversationId] = users
        return ConversationPeekers(heardAt: heardAt, present: next)
    }
}
