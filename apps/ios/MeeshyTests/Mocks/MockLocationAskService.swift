import Foundation
import MeeshySDK
@testable import Meeshy

/// Le porteur de « Tu es où ? » en double : il garde chaque demande et chaque réponse, et rend l'issue stubée.
final class MockLocationAskSender: LocationAskSending, @unchecked Sendable {
    private let lock = NSLock()
    var askResult: LocationAskOutcome = .asked(askId: "a1", at: Date(timeIntervalSince1970: 0))
    var answerResult: LocationAskAnswerOutcome = .answered(at: Date(timeIntervalSince1970: 0))
    private var storedAsks: [(userId: String, own: LocationAskPosition?)] = []
    private var storedAnswers: [(askId: String, answer: LocationAskAnswer, position: LocationAskPosition?)] = []

    var asks: [(userId: String, own: LocationAskPosition?)] { lock.withLock { storedAsks } }
    var answers: [(askId: String, answer: LocationAskAnswer, position: LocationAskPosition?)] { lock.withLock { storedAnswers } }
    var askCallCount: Int { asks.count }
    var answerCallCount: Int { answers.count }

    func ask(userId: String, own: LocationAskPosition?) async -> LocationAskOutcome {
        lock.withLock { storedAsks.append((userId, own)) }
        return askResult
    }

    func answer(askId: String, answer: LocationAskAnswer, position: LocationAskPosition?) async -> LocationAskAnswerOutcome {
        lock.withLock { storedAnswers.append((askId, answer, position)) }
        return answerResult
    }

    func reset() {
        lock.withLock {
            storedAsks = []
            storedAnswers = []
        }
    }
}

/// Le service REST de « Tu es où ? » en double.
final class MockLocationAskService: LocationAskServiceProviding, @unchecked Sendable {
    private let lock = NSLock()
    var askResult: LocationAskOutcome = .asked(askId: "r1", at: Date(timeIntervalSince1970: 0))
    var answerResult: LocationAskAnswerOutcome = .answered(at: Date(timeIntervalSince1970: 0))
    var withdrawResult: LocationKnownWithdrawOutcome = .withdrawn
    private var storedAnswers: [(askId: String, answer: LocationAskAnswer, position: LocationAskPosition?)] = []
    private var storedWithdrawals: [String] = []
    private var asked = 0

    var answers: [(askId: String, answer: LocationAskAnswer, position: LocationAskPosition?)] { lock.withLock { storedAnswers } }
    var withdrawals: [String] { lock.withLock { storedWithdrawals } }
    var askCallCount: Int { lock.withLock { asked } }

    func ask(userId: String, own: LocationAskPosition?) async -> LocationAskOutcome {
        lock.withLock { asked += 1 }
        return askResult
    }

    func answerAsk(askId: String, answer: LocationAskAnswer, position: LocationAskPosition?) async -> LocationAskAnswerOutcome {
        lock.withLock { storedAnswers.append((askId, answer, position)) }
        return answerResult
    }

    func withdrawKnown(userId: String) async -> LocationKnownWithdrawOutcome {
        lock.withLock { storedWithdrawals.append(userId) }
        return withdrawResult
    }

    func reset() {
        lock.withLock {
            storedAnswers = []
            storedWithdrawals = []
            asked = 0
        }
    }
}

/// La lecture de ma position en double : une permission réglée, une mesure stubée, et le nombre de lectures.
@MainActor
final class MockLocationAskPositionReader: LocationAskPositionReading {
    private(set) var permission: LocationAskPermission
    private let position: LocationAskPosition?
    private(set) var readCallCount = 0
    /// La permission après une lecture (« Oui » a fait surgir l'invite et l'utilisateur a refusé).
    var permissionAfterRead: LocationAskPermission?

    nonisolated deinit {}

    init(permission: LocationAskPermission = .granted, position: LocationAskPosition? = nil) {
        self.permission = permission
        self.position = position
    }

    func readPosition() async -> LocationAskPosition? {
        readCallCount += 1
        if let after = permissionAfterRead { permission = after }
        return position
    }
}

/// Le journal « ma position est chez lui », en mémoire.
@MainActor
final class MemoryLocationKnownSentLog: LocationKnownSentLogging {
    private(set) var ids: Set<String> = []

    nonisolated deinit {}

    func contains(_ userId: String) -> Bool { ids.contains(userId) }
    func insert(_ userId: String) { ids.insert(userId) }
    func remove(_ userId: String) { ids.remove(userId) }
}
