import Foundation
import Combine
import MeeshySDK
import XCTest

final class MockConversationSyncEngine: ConversationSyncEngineProviding, @unchecked Sendable {

    // MARK: - Publishers

    private let _conversationsDidChange = PassthroughSubject<Void, Never>()
    private let _messagesDidChange = PassthroughSubject<String, Never>()
    private let _totalConversationsUnread = CurrentValueSubject<Int, Never>(0)

    var conversationsDidChange: AnyPublisher<Void, Never> { _conversationsDidChange.eraseToAnyPublisher() }
    var messagesDidChange: AnyPublisher<String, Never> { _messagesDidChange.eraseToAnyPublisher() }
    var totalConversationsUnread: AnyPublisher<Int, Never> { _totalConversationsUnread.eraseToAnyPublisher() }
    var totalConversationsUnreadValue: Int { _totalConversationsUnread.value }

    // MARK: - Stubbing

    var fullSyncResult: Bool = true
    /// Le vrai moteur rend `false` (`CancellationError`) quand la tâche qui l'appelle est annulée (#23313).
    var fullSyncFailsWhenCancelled = false
    private(set) var fullSyncSawCancellation = false
    var syncSinceLastCheckpointResult: Bool = true

    // MARK: - Call Tracking

    var fullSyncCallCount = 0
    var syncSinceLastCheckpointCallCount = 0
    var ensureMessagesCallCount = 0
    var fetchOlderMessagesCallCount = 0
    var cleanupRetentionCallCount = 0
    var startSocketRelayCallCount = 0
    var stopSocketRelayCallCount = 0
    var markConversationReadLocallyCallCount = 0
    var lastMarkReadConversationId: String?
    var markConversationUnreadLocallyCallCount = 0
    var lastMarkUnreadConversationId: String?
    var updateConversationAfterSendCallCount = 0

    /// Optional hook invoked inside `syncSinceLastCheckpoint()` so tests can
    /// fulfill an expectation the moment the delta sync runs, instead of
    /// waiting on a fixed delay.
    var onSyncSinceLastCheckpoint: (() -> Void)?

    // MARK: - Protocol Conformance

    @discardableResult
    func fullSync() async -> Bool {
        fullSyncCallCount += 1
        if Task.isCancelled { fullSyncSawCancellation = true }
        if fullSyncFailsWhenCancelled && Task.isCancelled { return false }
        return fullSyncResult
    }

    @discardableResult
    func syncSinceLastCheckpoint() async -> Bool {
        syncSinceLastCheckpointCallCount += 1
        onSyncSinceLastCheckpoint?()
        return syncSinceLastCheckpointResult
    }

    var lastEnsureMessagesForce: Bool?
    func ensureMessages(for conversationId: String, force: Bool) async {
        ensureMessagesCallCount += 1
        lastEnsureMessagesForce = force
    }

    private(set) var ensuredHolding: [String] = []

    func ensureMessages(for conversationId: String, holding messageId: String?) async {
        ensuredHolding.append("\(conversationId)>\(messageId ?? "-")")
    }

    func fetchOlderMessages(for conversationId: String, before messageId: String) async {
        fetchOlderMessagesCallCount += 1
    }

    func cleanupRetentionIfNeeded() async {
        cleanupRetentionCallCount += 1
    }

    func startSocketRelay() async {
        startSocketRelayCallCount += 1
    }

    func stopSocketRelay() async {
        stopSocketRelayCallCount += 1
    }

    func markConversationReadLocally(_ conversationId: String) async {
        markConversationReadLocallyCallCount += 1
        lastMarkReadConversationId = conversationId
    }

    func markConversationUnreadLocally(_ conversationId: String) async {
        markConversationUnreadLocallyCallCount += 1
        lastMarkUnreadConversationId = conversationId
    }

    /// Dernière facette appliquée — permet aux tests d'affirmer que la ligne
    /// reçoit bien les pièces jointes et les effets du message envoyé, et pas
    /// seulement son texte.
    var lastSentFacet: LastMessageFacet?

    func updateConversationAfterSend(_ facet: LastMessageFacet, conversationId: String) async {
        updateConversationAfterSendCallCount += 1
        lastSentFacet = facet
    }

    var noteUnreadRemainingCalls: [(conversationId: String, remaining: Int)] = []
    func noteUnreadRemaining(_ conversationId: String, _ remaining: Int) {
        noteUnreadRemainingCalls.append((conversationId, remaining))
    }

    var setCurrentlyOpenConversationCallCount = 0
    var lastSetCurrentlyOpenConversationId: String?
    var currentlyOpenConversationId: String?
    var openCounts: [String: Int] = [:]
    var openConversationCalls: [String] = []
    var closeConversationCalls: [String] = []
    var openConversationIds: Set<String> { Set(openCounts.keys) }
    func openConversation(_ conversationId: String) {
        openConversationCalls.append(conversationId)
        openCounts[conversationId, default: 0] += 1
        currentlyOpenConversationId = conversationId
    }
    var forgetOpenedViewOnceCalls: [(conversationId: String, messageId: String)] = []
    func forgetOpenedViewOnce(conversationId: String, messageId: String) async {
        forgetOpenedViewOnceCalls.append((conversationId, messageId))
    }
    func closeConversation(_ conversationId: String) {
        closeConversationCalls.append(conversationId)
        guard let count = openCounts[conversationId] else { return }
        if count > 1 { openCounts[conversationId] = count - 1 } else { openCounts.removeValue(forKey: conversationId) }
        if currentlyOpenConversationId == conversationId, openCounts[conversationId] == nil {
            currentlyOpenConversationId = openCounts.keys.sorted().last
        }
    }
    func setCurrentlyOpenConversation(_ conversationId: String?) {
        setCurrentlyOpenConversationCallCount += 1
        lastSetCurrentlyOpenConversationId = conversationId
        currentlyOpenConversationId = conversationId
        openCounts = conversationId.map { [$0: 1] } ?? [:]
    }

    // MARK: - Simulation Helpers

    func simulateConversationsChanged() {
        _conversationsDidChange.send(())
    }

    func simulateMessagesChanged(conversationId: String) {
        _messagesDidChange.send(conversationId)
    }

    func simulateTotalUnread(_ value: Int) {
        _totalConversationsUnread.send(value)
    }

    // MARK: - Reset

    func reset() {
        fullSyncResult = true
        syncSinceLastCheckpointResult = true
        fullSyncCallCount = 0
        syncSinceLastCheckpointCallCount = 0
        ensureMessagesCallCount = 0
        lastEnsureMessagesForce = nil
        ensuredHolding = []
        fetchOlderMessagesCallCount = 0
        cleanupRetentionCallCount = 0
        startSocketRelayCallCount = 0
        stopSocketRelayCallCount = 0
        markConversationReadLocallyCallCount = 0
        lastMarkReadConversationId = nil
        markConversationUnreadLocallyCallCount = 0
        lastMarkUnreadConversationId = nil
        updateConversationAfterSendCallCount = 0
        noteUnreadRemainingCalls = []
        setCurrentlyOpenConversationCallCount = 0
        lastSetCurrentlyOpenConversationId = nil
        currentlyOpenConversationId = nil
        openCounts = [:]
        openConversationCalls = []
        closeConversationCalls = []
        onSyncSinceLastCheckpoint = nil
    }
}
