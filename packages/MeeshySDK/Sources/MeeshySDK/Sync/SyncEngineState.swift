import Foundation

struct SyncOwnership<Waiter: Sendable>: Sendable {
    private(set) var owner: String?
    private var waiters: [Waiter] = []

    mutating func claim(_ candidate: String) -> (claimed: Bool, released: [Waiter]) {
        guard owner != candidate else { return (false, []) }
        owner = candidate
        return (true, takeWaiters())
    }

    mutating func release(_ candidate: String) -> [Waiter] {
        guard owner == candidate else { return [] }
        owner = nil
        return takeWaiters()
    }

    mutating func admit(_ candidate: String, _ waiter: Waiter) -> Bool {
        guard owner == candidate else { return true }
        waiters.append(waiter)
        return false
    }

    private mutating func takeWaiters() -> [Waiter] {
        defer { waiters = [] }
        return waiters
    }
}

typealias APIMessagePersistor = @Sendable @concurrent ([APIMessage]) async -> Void
typealias RealtimeMessagePersistor = @Sendable @concurrent (RealtimeMessageMutation) async -> Void

typealias MessageTranslationsReader = @Sendable @concurrent (String) async -> [TranslationRecord]

typealias ServedUnreadObserver = @Sendable @concurrent ([String]) async -> Void

struct SyncEngineState: Sendable {
    var ownership = SyncOwnership<CheckedContinuation<Void, Never>>()
    var apiMessagePersistor: APIMessagePersistor?
    var realtimeMessagePersistor: RealtimeMessagePersistor?
    var messageTranslationsReader: MessageTranslationsReader?
    var servedUnreadObserver: ServedUnreadObserver?
    var threadSweepStore: ThreadSweepStore?
    var conversationSeals: ServedSignalAdmission.ConversationSeals?
    var lastDeltaSyncAt: Date = .distantPast
    var reconnectCatchUpPending = false
    var listDeltaValidator: ListDeltaValidator?
    var rankBeforeSend = RowRankBeforeSend()
    /// La liste du cache a été rattrapée depuis la dernière coupure du socket (#26649).
    private(set) var listIsCaughtUp = false

    mutating func takeReconnectCatchUp() -> Bool {
        defer { reconnectCatchUpPending = false }
        return reconnectCatchUpPending
    }

    /// Le socket revient d'une coupure : ce que la liste dit date d'avant elle.
    mutating func noteReconnection() {
        reconnectCatchUpPending = true
        listIsCaughtUp = false
    }

    /// Un ÉCHEC ne compte pas dans l'anti-rafale : au réveil, le premier essai tombe souvent sur un réseau pas encore
    /// rétabli, et le signal suivant doit retenter au lieu d'être absorbé (#7787). Une page tronquée ne rattrape pas la
    /// liste, et une reconnexion survenue pendant la passe la rend insuffisante : la suivante est déjà demandée.
    mutating func noteDelta(succeeded: Bool, readAll: Bool) {
        if !succeeded { lastDeltaSyncAt = .distantPast }
        listIsCaughtUp = succeeded && readAll && !reconnectCatchUpPending
    }

    mutating func noteFullRead() {
        listIsCaughtUp = !reconnectCatchUpPending
    }

    mutating func forgetDelta() {
        lastDeltaSyncAt = .distantPast
        listIsCaughtUp = false
    }
}
