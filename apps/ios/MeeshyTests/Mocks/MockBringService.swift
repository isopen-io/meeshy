import Foundation
import MeeshySDK
@testable import Meeshy

final class MockBringService: BringProviding, @unchecked Sendable {
    init() {}

    var availabilityResult: Result<BringAvailability, Error> = .failure(NSError(domain: "MockBringService", code: 0))
    var sendOutcome: BringSendOutcome = .failed
    var stopError: Error?
    /// Ce qui se passe pendant que l'arrêt voyage.
    var onStop: (@Sendable () async -> Void)?
    var settingsResult: Result<RelationPersonSettings, Error> = .failure(NSError(domain: "MockBringService", code: 0))
    /// Joué UNE fois PENDANT la lecture des réglages, après que la réponse est fixée : le témoin y fait un geste local.
    var onSettings: (@Sendable () async -> Void)?
    var setBlockedResult: Result<RelationPersonSettings, Error> = .failure(NSError(domain: "MockBringService", code: 0))

    private(set) var sentTo: [String] = []
    /// Le message joint à chaque envoi : `nil` pour un Bring sans message.
    private(set) var sentMessages: [BringMessage?] = []
    private(set) var stopped: [String] = []
    /// Ce que chaque arrêt a dit à la personne qui sonne : `nil` pour « Arrêter ».
    private(set) var replies: [BringStopReply?] = []
    private(set) var blockedWrites: [Bool] = []
    private(set) var blockedSettings: [RelationReceptionSetting] = []
    private(set) var grantWrites: [Bool] = []
    private(set) var grantedShares: [RelationShareGrant] = []
    private(set) var subscriptionWrites: [Bool] = []

    func availability(userId: String) async throws -> BringAvailability {
        try availabilityResult.get()
    }

    func send(userId: String, message: BringMessage?) async -> BringSendOutcome {
        sentMessages.append(message)
        sentTo.append(userId)
        return sendOutcome
    }

    func stop(bringId: String, reply: BringStopReply?) async throws {
        stopped.append(bringId)
        replies.append(reply)
        await onStop?()
        if let stopError { throw stopError }
    }

    func personSettings(userId: String) async throws -> RelationPersonSettings {
        let result = settingsResult
        let hook = onSettings
        onSettings = nil
        await hook?()
        return try result.get()
    }

    func setReceptionBlocked(_ setting: RelationReceptionSetting, userId: String, blocked: Bool) async throws -> RelationPersonSettings {
        blockedSettings.append(setting)
        blockedWrites.append(blocked)
        return try setBlockedResult.get()
    }

    func setShareGranted(_ grant: RelationShareGrant, userId: String, granted: Bool) async throws -> RelationPersonSettings {
        grantedShares.append(grant)
        grantWrites.append(granted)
        return try setBlockedResult.get()
    }

    func setSubscribed(_ subscription: RelationSubscription, userId: String, subscribed: Bool) async throws -> RelationPersonSettings {
        subscriptionWrites.append(subscribed)
        return try setBlockedResult.get()
    }
}

@MainActor
final class FakeBringRinger: BringRinging {
    private(set) var starts = 0
    private(set) var stops = 0
    var isRinging: Bool { starts > stops }

    nonisolated deinit {}

    func startRinging() { starts += 1 }
    func stopRinging() { stops += 1 }
}

/// Le portrait de la personne qui sonne : ce que les caches savent, puis ce que le réseau sert.
@MainActor
final class FakeBringPortraits: BringPortraitResolving {
    private let known: BringPortrait?
    private let fetched: BringPortrait?
    private(set) var fetches = 0

    nonisolated deinit {}

    init(known: BringPortrait? = nil, fetched: BringPortrait? = nil) {
        self.known = known
        self.fetched = fetched
    }

    func known(_ userId: String) async -> BringPortrait? { known }

    func fetch(_ userId: String) async -> BringPortrait? {
        fetches += 1
        return fetched
    }
}

@MainActor
final class FakeBringNotices: BringNoticing {
    private(set) var notSent: [String] = []
    private(set) var retry: (() -> Void)?
    private(set) var withdrawals = 0

    nonisolated deinit {}

    func retryWithdrawn() { withdrawals += 1 }

    func notSent(_ text: String, retry: @escaping () -> Void) {
        notSent.append(text)
        self.retry = retry
    }
}

@MainActor
final class FakeTalkieSink: TalkieSink {
    struct Played: Equatable {
        let talkieId: String
        let data: Data
    }

    private(set) var prepared: [String] = []
    private(set) var preparedSenders: [String] = []
    private(set) var played: [Played] = []
    private(set) var silenced: [String] = []
    private(set) var released: [String] = []

    nonisolated deinit {}

    func prepare(_ talkieId: String, fromUserId: String) {
        prepared.append(talkieId)
        preparedSenders.append(fromUserId)
    }
    func play(_ talkieId: String, _ data: Data) { played.append(Played(talkieId: talkieId, data: data)) }
    func silence(_ talkieId: String) { silenced.append(talkieId) }
    func release(_ talkieId: String) { released.append(talkieId) }
}
