import Combine
import XCTest
@testable import MeeshySDK

private final class RelationRegistrar: SocketEventRegistering {
    private var receivers: [String: ([Any]) -> Void] = [:]

    func listen(_ event: String, _ receive: @escaping ([Any]) -> Void) {
        receivers[event] = receive
    }

    func deliver(_ event: String, _ payload: [String: Any]) {
        receivers[event]?([payload])
    }
}

/// Les quatre événements du lien (#13933, #13938) : `relation:level-raised`,
/// `relation:ritual-started|progress|completed`, tous serveur -> client sur la
/// room `user:<id>`. Une baisse ne s'annonce jamais à l'autre (RG-07) ; mes propres
/// gestes, faits sur un autre de mes appareils, arrivent à ma seule room (#19366).
final class RelationSocketEventsTests: XCTestCase {

    private func installed() -> RelationRegistrar {
        let registrar = RelationRegistrar()
        registrar.install(MessageSocketRoutes.all(for: .shared))
        return registrar
    }

    private func firstValue<P: Publisher>(
        of publisher: P,
        where matches: @escaping (P.Output) -> Bool,
        after trigger: () -> Void
    ) async -> Bool where P.Failure == Never {
        let published = expectation(description: "publication")
        let subscription = publisher.sink { if matches($0) { published.fulfill() } }
        trigger()
        await fulfillment(of: [published], timeout: 2)
        subscription.cancel()
        return true
    }

    func test_theWireNamesAreTheServerOnes() {
        XCTAssertEqual(SocketEvent.relationLevelRaised.rawValue, "relation:level-raised")
        XCTAssertEqual(SocketEvent.relationRitualStarted.rawValue, "relation:ritual-started")
        XCTAssertEqual(SocketEvent.relationRitualProgress.rawValue, "relation:ritual-progress")
        XCTAssertEqual(SocketEvent.relationRitualCompleted.rawValue, "relation:ritual-completed")
        XCTAssertEqual(SocketEvent.relationSettingsChanged.rawValue, "relation:settings-changed")
    }

    // MARK: - relation:settings-changed (#19397, #22123)

    func test_settingsChangedIsDeliveredDecoded_withItsFamily() async {
        let registrar = installed()
        let user = "u-\(UUID().uuidString)"
        _ = await firstValue(of: RelationEvents.settingsChanged, where: { $0.userId == user && $0.scope == .phoneReachability }) {
            registrar.deliver("relation:settings-changed", [
                "userId": user, "scope": "phone-reachability", "at": "2026-12-06T01:00:00.000Z",
            ])
        }
    }

    func test_settingsChanged_anUnknownFamilyDecodesAndConcernsNoSheet() async {
        let registrar = installed()
        let user = "u-\(UUID().uuidString)"
        _ = await firstValue(of: RelationEvents.settingsChanged, where: { $0.userId == user && $0.scope == nil }) {
            registrar.deliver("relation:settings-changed", ["userId": user, "scope": "future-family"])
        }
        let event = RelationSettingsChangedEvent(userId: user, scope: nil, at: nil)
        XCTAssertFalse(event.concerns(userId: user, scope: .person))
        XCTAssertFalse(event.concerns(userId: user, scope: .battery))
    }

    func test_settingsChanged_concernsOnlyThatPersonAndThatFamily() {
        let event = RelationSettingsChangedEvent(userId: "bob", scope: .battery, at: nil)
        XCTAssertTrue(event.concerns(userId: "bob", scope: .battery))
        XCTAssertFalse(event.concerns(userId: "bob", scope: .person))
        XCTAssertFalse(event.concerns(userId: "alice", scope: .battery))
        XCTAssertFalse(RelationSettingsChangedEvent(userId: "", scope: .battery, at: nil).concerns(userId: "", scope: .battery))
    }

    func test_levelRaisedIsDeliveredDecoded() async {
        let registrar = installed()
        let user = "raised-\(UUID().uuidString)"
        _ = await firstValue(of: RelationEvents.levelRaised, where: { $0.userId == user && $0.level == .close }) {
            registrar.deliver("relation:level-raised", ["userId": user, "level": "CLOSE", "at": "2026-11-01T10:00:00.000Z"])
        }
    }

    // MARK: - Mes gestes, faits sur un autre de mes appareils (#19366)

    func test_theOwnGesturesWireNamesAreTheServerOnes() {
        XCTAssertEqual(SocketEvent.relationLevelLowered.rawValue, "relation:level-lowered")
        XCTAssertEqual(SocketEvent.userBlockedByMe.rawValue, "user:blocked-by-me")
        XCTAssertEqual(SocketEvent.userUnblockedByMe.rawValue, "user:unblocked-by-me")
    }

    func test_levelLoweredIsDeliveredWithTheTwoServedLevels() async {
        let registrar = installed()
        let user = "lowered-\(UUID().uuidString)"
        let expected = RelationLevelLoweredEvent(userId: user, grantedByMe: .close, effectiveLevel: .friend)
        _ = await firstValue(of: RelationEvents.ownGestures, where: { $0 == .lowered(expected) }) {
            registrar.deliver("relation:level-lowered", [
                "userId": user, "grantedByMe": "CLOSE", "effectiveLevel": "FRIEND", "at": "2026-12-28T10:00:00.000Z",
            ])
        }
    }

    func test_blockedAndUnblockedByMeAreDelivered() async {
        let registrar = installed()
        let user = "blocked-\(UUID().uuidString)"
        _ = await firstValue(of: RelationEvents.ownGestures, where: { $0 == .blocked(userId: user) }) {
            registrar.deliver("user:blocked-by-me", ["userId": user, "at": "2026-12-28T10:00:00.000Z"])
        }
        _ = await firstValue(of: RelationEvents.ownGestures, where: { $0 == .unblocked(userId: user) }) {
            registrar.deliver("user:unblocked-by-me", ["userId": user, "at": "2026-12-28T10:00:00.000Z"])
        }
    }

    func test_loweredByTheEvent_copiesTheServedLevels_andOnlyOnce() {
        let link = RelationLink(userId: "u1", effectiveLevel: .close, grantedByMe: .blood, accessLevel: .close)
        let event = RelationLevelLoweredEvent(userId: "u1", grantedByMe: .friend, effectiveLevel: .friend)

        let lowered = link.lowered(by: event)

        XCTAssertEqual(lowered.effectiveLevel, .friend)
        XCTAssertEqual(lowered.grantedByMe, .friend)
        XCTAssertEqual(lowered.accessLevel, .friend)
        XCTAssertEqual(lowered.lowered(by: event), lowered)
    }

    func test_loweredByTheEvent_keepsTheTeamToolLevel() {
        let link = RelationLink(userId: "u1", effectiveLevel: .friend, grantedByMe: .friend, accessLevel: .blood)

        let lowered = link.lowered(by: RelationLevelLoweredEvent(userId: "u1", grantedByMe: .acquaintance, effectiveLevel: .acquaintance))

        XCTAssertEqual(lowered.accessLevel, .blood)
    }

    func test_ritualStartedIsDeliveredWithItsHoldWindow() async {
        let registrar = installed()
        let token = "tok-\(UUID().uuidString)"
        _ = await firstValue(of: RelationEvents.ritualStarted, where: { $0.token == token && $0.holdWindowMs == 15_000 && $0.userId == "u9" }) {
            registrar.deliver("relation:ritual-started", [
                "token": token, "userId": "u9", "requestId": "r1",
                "expiresAt": "2026-11-01T10:01:00.000Z", "holdWindowMs": 15_000,
            ])
        }
    }

    func test_ritualProgressIsDeliveredWithItsStage() async {
        let registrar = installed()
        let token = "tok-\(UUID().uuidString)"
        _ = await firstValue(of: RelationEvents.ritualProgress, where: { $0.token == token && $0.stage == .held }) {
            registrar.deliver("relation:ritual-progress", ["token": token, "userId": "u9", "stage": "held"])
        }
    }

    func test_anUnknownStageIsKeptAsNilNotACrash() async {
        let registrar = installed()
        let token = "tok-\(UUID().uuidString)"
        _ = await firstValue(of: RelationEvents.ritualProgress, where: { $0.token == token && $0.stage == nil }) {
            registrar.deliver("relation:ritual-progress", ["token": token, "userId": "u9", "stage": "teleported"])
        }
    }

    func test_ritualCompletedIsDeliveredWithTheSealedLevel() async {
        let registrar = installed()
        let token = "tok-\(UUID().uuidString)"
        _ = await firstValue(of: RelationEvents.ritualCompleted, where: { $0.token == token && $0.level == .blood }) {
            registrar.deliver("relation:ritual-completed", [
                "token": token, "userId": "u9", "level": "BLOOD", "at": "2026-11-01T10:00:30.000Z",
            ])
        }
    }
}
