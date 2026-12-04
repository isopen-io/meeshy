import Combine
import XCTest
@testable import MeeshySDK

private final class GroupChallengeRegistrar: SocketEventRegistering {
    private var receivers: [String: ([Any]) -> Void] = [:]

    func listen(_ event: String, _ receive: @escaping ([Any]) -> Void) {
        receivers[event] = receive
    }

    func deliver(_ event: String, _ payload: [String: Any]) {
        receivers[event]?([payload])
    }
}

/// `group-challenge:progressed` (#21222, client iOS #21256) — `{ conversationId, weekKey }` dans la room d'une
/// conversation quand un geste fait avancer le défi de groupe de la semaine. Il ne porte pas l'état : il dit « relis la
/// semaine de cette conversation ». Une charge sans conversation ne désigne rien et ne passe pas.
final class GroupChallengeProgressedEventTests: XCTestCase {

    private func decode(_ json: String) throws -> GroupChallengeProgressedEvent {
        try JSONDecoder().decode(GroupChallengeProgressedEvent.self, from: Data(json.utf8))
    }

    func test_decode_readsTheConversationAndTheWeek() throws {
        let event = try decode(#"{"conversationId":"c1","weekKey":"2026-11-30"}"#)
        XCTAssertEqual(event.conversationId, "c1")
        XCTAssertEqual(event.weekKey, "2026-11-30")
    }

    func test_decode_withoutWeekKey_stillDesignatesTheConversation() throws {
        XCTAssertEqual(try decode(#"{"conversationId":"c1"}"#).conversationId, "c1")
    }

    func test_decode_withoutConversation_designatesNothing() {
        XCTAssertThrowsError(try decode(#"{"weekKey":"2026-11-30"}"#))
    }

    func test_decode_ignoresFieldsItDoesNotKnow() throws {
        XCTAssertEqual(try decode(#"{"conversationId":"c1","weekKey":"2026-11-30","total":4}"#).conversationId, "c1")
    }

    func test_wireName_isTheGatewayName() {
        XCTAssertEqual(SocketEvent.groupChallengeProgressed.rawValue, "group-challenge:progressed")
    }

    func test_route_postsTheDecodedEventOnItsNotification() {
        let registrar = GroupChallengeRegistrar()
        registrar.install(MessageSocketRoutes.all(for: .shared))
        let conversation = "conv-\(Int.random(in: 100...999))"
        let posted = expectation(forNotification: .groupChallengeProgressed, object: nil) { note in
            (note.object as? GroupChallengeProgressedEvent)?.conversationId == conversation
        }

        registrar.deliver("group-challenge:progressed", ["conversationId": conversation, "weekKey": "2026-11-30"])

        wait(for: [posted], timeout: 2)
    }
}

/// Ce qui fait relire la semaine d'UNE conversation : son annonce, et chaque reconnexion (une avancée faite pendant la
/// coupure n'a été annoncée à personne). L'annonce d'une autre conversation ne relit rien.
@MainActor
final class GroupChallengeLiveTests: XCTestCase {

    private func event(_ conversationId: String) -> GroupChallengeProgressedEvent {
        GroupChallengeProgressedEvent(conversationId: conversationId, weekKey: "2026-11-30")
    }

    func test_signals_relayTheAnnouncementOfThisConversationOnly() {
        let center = NotificationCenter()
        let reconnect = PassthroughSubject<Void, Never>()
        var received = 0
        let subscription = GroupChallengeLive.signals(
            conversationId: "c1", center: center, reconnect: reconnect.eraseToAnyPublisher()
        ).sink { _ in received += 1 }

        center.post(name: .groupChallengeProgressed, object: event("c2"))
        center.post(name: .groupChallengeProgressed, object: "illisible")
        XCTAssertEqual(received, 0)

        center.post(name: .groupChallengeProgressed, object: event("c1"))
        XCTAssertEqual(received, 1)
        subscription.cancel()
    }

    func test_signals_relayEachReconnection() {
        let reconnect = PassthroughSubject<Void, Never>()
        var received = 0
        let subscription = GroupChallengeLive.signals(
            conversationId: "c1", center: NotificationCenter(), reconnect: reconnect.eraseToAnyPublisher()
        ).sink { _ in received += 1 }

        reconnect.send(())
        reconnect.send(())

        XCTAssertEqual(received, 2)
        subscription.cancel()
    }

    func test_follow_listensBeforeTheOpeningRead_soAnAnnouncementDuringItIsNotLost() async {
        let probe = LiveProbe()
        let refreshed = expectation(description: "la semaine se relit")
        let task = Task { @MainActor in
            await GroupChallengeLive.follow(probe.publisher, open: {
                probe.signals.send(())
            }, refresh: {
                refreshed.fulfill()
            })
        }

        await fulfillment(of: [refreshed], timeout: 2)
        task.cancel()
    }

    func test_follow_foldsCloseAnnouncementsIntoOneRead() async {
        let probe = LiveProbe()
        let first = expectation(description: "une relecture")
        let extra = expectation(description: "aucune relecture de plus")
        extra.isInverted = true
        let task = Task { @MainActor in
            await GroupChallengeLive.follow(probe.publisher, open: {
                probe.signals.send(())
                probe.signals.send(())
                probe.signals.send(())
            }, refresh: {
                probe.reads += 1
                if probe.reads == 1 { first.fulfill() } else { extra.fulfill() }
            })
        }

        await fulfillment(of: [first], timeout: 2)
        await fulfillment(of: [extra], timeout: 0.3)
        XCTAssertEqual(probe.reads, 1)
        task.cancel()
    }

    func test_follow_readsAgainForALaterAnnouncement() async {
        let probe = LiveProbe()
        let opened = expectation(description: "lecture d'ouverture")
        let refreshed = expectation(description: "relecture")
        let task = Task { @MainActor in
            await GroupChallengeLive.follow(probe.publisher, open: {
                opened.fulfill()
            }, refresh: {
                refreshed.fulfill()
            })
        }

        await fulfillment(of: [opened], timeout: 2)
        probe.signals.send(())
        await fulfillment(of: [refreshed], timeout: 2)
        task.cancel()
    }

    func test_follow_stopsWhenItsTaskIsCancelled() async {
        let probe = LiveProbe()
        let opened = expectation(description: "lecture d'ouverture")
        let ended = expectation(description: "l'écoute s'arrête")
        let refreshed = expectation(description: "aucune relecture après l'arrêt")
        refreshed.isInverted = true
        let task = Task { @MainActor in
            await GroupChallengeLive.follow(probe.publisher, open: {
                opened.fulfill()
            }, refresh: {
                refreshed.fulfill()
            })
            ended.fulfill()
        }

        await fulfillment(of: [opened], timeout: 2)
        task.cancel()
        await fulfillment(of: [ended], timeout: 2)
        probe.signals.send(())
        await fulfillment(of: [refreshed], timeout: 0.3)
    }
}

/// Le sujet et le compteur d'un témoin, isolés sur l'acteur principal pour traverser la tâche qui écoute.
@MainActor
private final class LiveProbe {
    let signals = PassthroughSubject<Void, Never>()
    var reads = 0

    var publisher: AnyPublisher<Void, Never> { signals.eraseToAnyPublisher() }
}
