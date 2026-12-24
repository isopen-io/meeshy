import Foundation

/// Un épiage vu pendant la session de l'app (#26295) : qui, depuis quand, jusqu'à quand. L'heure est celle de
/// l'appareil : le contrat n'en transporte aucune.
public struct ConversationPeekSession: Equatable, Sendable, Identifiable {
    public let id: Int
    public let userId: String
    public let startedAt: Date
    /// `nil` : en cours.
    public let endedAt: Date?
    /// Fermé parce que NOTRE lien est tombé, pas parce que la personne a arrêté : le même épiage peut reprendre.
    let isInterrupted: Bool

    public var isOngoing: Bool { endedAt == nil }

    init(id: Int, userId: String, startedAt: Date, endedAt: Date? = nil, isInterrupted: Bool = false) {
        self.id = id
        self.userId = userId
        self.startedAt = startedAt
        self.endedAt = endedAt
        self.isInterrupted = isInterrupted
    }

    func ended(at instant: Date, isInterrupted: Bool) -> ConversationPeekSession {
        ConversationPeekSession(id: id, userId: userId, startedAt: startedAt, endedAt: max(instant, startedAt),
                                isInterrupted: isInterrupted)
    }

    func resumed() -> ConversationPeekSession {
        ConversationPeekSession(id: id, userId: userId, startedAt: startedAt)
    }

    /// La personne est réannoncée assez tôt après la coupure de notre lien pour que ce soit le même épiage.
    func resumes(for userId: String, at instant: Date) -> Bool {
        guard isInterrupted, self.userId == userId, let endedAt else { return false }
        return instant.timeIntervalSince(endedAt) <= ConversationPeekingTiming.clientExpiry
    }

    var lastChange: Date { endedAt ?? startedAt }
}

/// Le journal des épiages de la session (#26295), DÉRIVÉ de ce que l'écran montre : les épieurs d'avant, ceux d'après,
/// et l'horloge du client. Un épieur qui paraît ouvre un épiage, un épieur qui disparaît le ferme ; un renouvellement
/// ne change pas les épieurs, donc rien.
///
/// Valeur immuable, en mémoire seulement : ni disque, ni envoi. Bornée, pour qu'une longue session ne la fasse pas
/// grandir sans fin.
public struct ConversationPeekJournal: Equatable, Sendable {
    public static let sessionLimit = 50
    public static let conversationLimit = 200

    /// Pourquoi des épieurs disparaissent.
    public enum Cause: Equatable, Sendable {
        /// Arrêt, silence, ouverture réelle : la personne n'épie plus.
        case announced
        /// Notre lien est tombé : on ne sait plus.
        case linkLost
    }

    /// Du plus ancien au plus récent.
    private let sessionsByConversation: [String: [ConversationPeekSession]]
    private let nextId: Int

    public init() {
        self.init(sessionsByConversation: [:], nextId: 0)
    }

    private init(sessionsByConversation: [String: [ConversationPeekSession]], nextId: Int) {
        self.sessionsByConversation = sessionsByConversation
        self.nextId = nextId
    }

    public var conversationIds: Set<String> { Set(sessionsByConversation.keys) }

    /// Les épiages d'une conversation, le plus récent d'abord.
    public func sessions(in conversationId: String) -> [ConversationPeekSession] {
        (sessionsByConversation[conversationId] ?? []).reversed()
    }

    public func noting(before: [String: Set<String>], after: [String: Set<String>], at instant: Date,
                       cause: Cause = .announced) -> ConversationPeekJournal {
        Set(before.keys).union(after.keys)
            .filter { before[$0] != after[$0] }
            .sorted()
            .reduce(self) { journal, conversationId in
                let was = before[conversationId] ?? []
                let now = after[conversationId] ?? []
                let closed = journal.closing(was.subtracting(now), in: conversationId, at: instant, cause: cause)
                return now.subtracting(was).sorted().reduce(closed) { $0.opening($1, in: conversationId, at: instant) }
            }
            .bounded()
    }

    private func closing(_ userIds: Set<String>, in conversationId: String, at instant: Date,
                         cause: Cause) -> ConversationPeekJournal {
        guard !userIds.isEmpty, let sessions = sessionsByConversation[conversationId] else { return self }
        return replacing(conversationId, with: sessions.map { session in
            guard session.isOngoing, userIds.contains(session.userId) else { return session }
            return session.ended(at: instant, isInterrupted: cause == .linkLost)
        })
    }

    private func opening(_ userId: String, in conversationId: String, at instant: Date) -> ConversationPeekJournal {
        let sessions = sessionsByConversation[conversationId] ?? []
        let last = sessions.last { $0.userId == userId }
        if let last, last.resumes(for: userId, at: instant) {
            return replacing(conversationId, with: sessions.map { $0.id == last.id ? $0.resumed() : $0 })
        }
        return replacing(conversationId,
                         with: sessions + [ConversationPeekSession(id: nextId, userId: userId, startedAt: instant)],
                         nextId: nextId + 1)
    }

    private func replacing(_ conversationId: String, with sessions: [ConversationPeekSession],
                           nextId: Int? = nil) -> ConversationPeekJournal {
        ConversationPeekJournal(
            sessionsByConversation: sessionsByConversation.merging(
                [conversationId: Array(sessions.suffix(Self.sessionLimit))], uniquingKeysWith: { _, latest in latest }),
            nextId: nextId ?? self.nextId
        )
    }

    /// Au-delà de la borne, les conversations dont rien n'a bougé depuis le plus longtemps s'oublient.
    private func bounded() -> ConversationPeekJournal {
        guard sessionsByConversation.count > Self.conversationLimit else { return self }
        let kept = sessionsByConversation
            .map { (id: $0.key, sessions: $0.value, lastChange: $0.value.map(\.lastChange).max() ?? .distantPast) }
            .sorted { ($0.lastChange, $0.id) > ($1.lastChange, $1.id) }
            .prefix(Self.conversationLimit)
        return ConversationPeekJournal(
            sessionsByConversation: Dictionary(kept.map { ($0.id, $0.sessions) }, uniquingKeysWith: { first, _ in first }),
            nextId: nextId
        )
    }
}
