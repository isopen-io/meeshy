import Combine
import Foundation
import MeeshyE2EE
import MeeshySDK
@testable import Meeshy

/// Un double de l'E2EE libsignal de l'app : il « scelle » sans libsignal (le
/// texte n'apparaît dans aucune enveloppe), rejoue les refus Sesame qu'on lui
/// donne et range le clair en mémoire.
nonisolated final class MockEndToEndMessaging: EndToEndMessagingProviding, @unchecked Sendable {
    private let lock = NSLock()
    private let outcomes = PassthroughSubject<E2EEOpenOutcome, Never>()

    /// `nil` : le scellement réussit ; sinon l'erreur levée AVANT toute remise.
    var sealError: (any Error)?
    var senderDeviceId: UInt32 = 1
    var envelopes = [E2EEOutgoingEnvelope(userId: "00000000000000000000cd77", deviceId: 1, registrationId: 42, type: 3, body: "c2NlbGzDqQ==")]
    var unapprovedOwnDevices: [UInt32] = []
    /// Combien de refus Sesame la remise peut absorber avant d'abandonner.
    var maxAttempts = 3

    private(set) var deliverCallCount = 0
    private(set) var deliveredContents: [E2EEContent] = []
    private(set) var deliverAttempts = 0
    private var stored: [String: E2EEPlaintextEntry] = [:]

    var remembered: [String: E2EEPlaintextEntry] { lock.withLock { stored } }

    var opened: AnyPublisher<E2EEOpenOutcome, Never> { outcomes.eraseToAnyPublisher() }

    private let sessionSubject = PassthroughSubject<String?, Never>()
    var sessions: AnyPublisher<String?, Never> { sessionSubject.eraseToAnyPublisher() }
    func announceSession(_ account: String?) { sessionSubject.send(account) }

    func publish(_ outcome: E2EEOpenOutcome) { outcomes.send(outcome) }

    func store(_ entry: E2EEPlaintextEntry, for messageId: String) {
        lock.withLock { stored[messageId] = entry }
    }

    func deliver<T: Sendable>(
        _ content: E2EEContent,
        from userId: String,
        to peerUserId: String,
        via deliver: @concurrent @Sendable (E2EESealedMessage) async throws -> T
    ) async throws -> T {
        let (error, sealed, attempts) = lock.withLock { () -> ((any Error)?, E2EESealedMessage, Int) in
            deliverCallCount += 1
            deliveredContents.append(content)
            return (sealError, E2EESealedMessage(senderDeviceId: senderDeviceId, envelopes: envelopes, unapprovedOwnDevices: unapprovedOwnDevices), maxAttempts)
        }
        if let error { throw error }
        for _ in 1...attempts {
            lock.withLock { deliverAttempts += 1 }
            do {
                return try await deliver(sealed)
            } catch is E2EEDevicesMismatch {
                continue
            }
        }
        throw E2EESealError.devicesMismatchUnresolved
    }

    /// Le compte dont le coffre est enrôlé ; `nil` : tout compte affirmé est servi.
    var vaultAccount: String?
    /// `false` : le rangement du clair échoue (session fermée, autre compte).
    var rememberAccepted = true
    private(set) var readAccounts: [String] = []

    @discardableResult
    func remember(_ content: E2EEContent, from senderUserId: String, as messageIds: [String]) async -> Bool {
        lock.withLock {
            guard rememberAccepted, serves(senderUserId) else { return false }
            messageIds.forEach { stored[$0] = .readable(content, senderUserId: senderUserId) }
            return true
        }
    }

    func plaintexts(for messageIds: [String], as account: String) async -> [String: E2EEPlaintextEntry] {
        let hook = lock.withLock { () -> (@MainActor @Sendable () async -> Void)? in
            plaintextsCallCount += 1
            requestedPlaintextKeys.append(contentsOf: messageIds)
            readAccounts.append(account)
            return onPlaintexts
        }
        if let hook { await hook() }
        return lock.withLock { serves(account) ? stored.filter { messageIds.contains($0.key) } : [:] }
    }

    /// Le coffre ne se lit pas : ses pièces sont inconnues, pas absentes.
    var piecesFailure: (any Error)?

    func pieces(of messageIds: [String], as account: String) async throws -> [E2EEAttachmentPointer] {
        try lock.withLock {
            if let piecesFailure { throw piecesFailure }
            guard serves(account) else { throw CancellationError() }
            return stored.filter { messageIds.contains($0.key) }.values.flatMap(\.pieces)
        }
    }

    /// `false` : le coffre refuse (session fermée, autre compte) et l'effacement attend.
    var erasureAccepted = true
    private(set) var erasedIds: [[String]] = []

    func erase(_ messageIds: [String], as account: String) async -> Bool {
        lock.withLock {
            erasedIds.append(messageIds)
            guard erasureAccepted, serves(account) else { return false }
            messageIds.forEach { stored[$0] = nil }
            return true
        }
    }

    func storedMessageIds(as account: String) async -> [String]? {
        lock.withLock { serves(account) ? stored.keys.sorted() : nil }
    }

    /// Les identifiants rangés, vus de l'extérieur du coffre (témoins).
    var storedIds: [String] { lock.withLock { stored.keys.sorted() } }

    /// Quand cet appareil a été enrôlé (R-3) ; `nil` : le coffre ne le sait pas.
    var enrollmentDate: Date?

    func enrolledAt(as account: String) async -> Date? {
        lock.withLock { serves(account) ? enrollmentDate : nil }
    }

    private func serves(_ account: String) -> Bool {
        vaultAccount.map { $0 == account } ?? true
    }

    /// Combien de fois le clair a été LU, et sous quelles clés.
    private(set) var plaintextsCallCount = 0
    private(set) var requestedPlaintextKeys: [String] = []
    /// Ce qui arrive PENDANT la lecture : un verrou, une déconnexion — ou une
    /// barrière qui tient la lecture en vol tant que le témoin ne la lève pas.
    var onPlaintexts: (@MainActor @Sendable () async -> Void)?
}
