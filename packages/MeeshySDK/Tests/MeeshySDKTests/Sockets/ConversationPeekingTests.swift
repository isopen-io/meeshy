import XCTest
import Combine
@testable import MeeshySDK

/// #26257 — « épie la conversation » : décodage des charges serveur (`PeekingEvent`, `PeekingSnapshotEvent`,
/// `packages/shared/types/socketio-events/presence.ts`) et état que ces trois événements alimentent, sous la règle
/// « est dans la conversation l'emporte ».
final class ConversationPeekingTests: XCTestCase {

    private let start = Date(timeIntervalSince1970: 1_000)

    private func peek(_ userId: String, _ conversationId: String) -> ConversationPeekingChange {
        ConversationPeekingChange(userId: userId, conversationId: conversationId)
    }

    private func view(_ userId: String, _ conversationId: String) -> ConversationViewingChange {
        ConversationViewingChange(userId: userId, conversationId: conversationId)
    }

    private func snapshot(_ conversationId: String, _ userIds: [String]) -> ConversationPeekingSnapshot {
        ConversationPeekingSnapshot(conversationId: conversationId, userIds: userIds)
    }

    // MARK: - Décodage

    func test_decodeChange_serverPayload_readsUserAndConversation() throws {
        let json = #"{"userId":"u1","conversationId":"c1"}"#
        XCTAssertEqual(try JSONDecoder().decode(ConversationPeekingChange.self, from: Data(json.utf8)), peek("u1", "c1"))
    }

    func test_decodeSnapshot_serverPayload_readsEveryPeeker() throws {
        let json = #"{"conversationId":"c1","userIds":["u1","u2"]}"#
        XCTAssertEqual(try JSONDecoder().decode(ConversationPeekingSnapshot.self, from: Data(json.utf8)),
                       snapshot("c1", ["u1", "u2"]))
    }

    // MARK: - Qui épie

    func test_started_marksThePeekerInThatConversationOnly() {
        let peekers = ConversationPeekers().applying(.started(peek("u1", "c1")), at: start)

        XCTAssertEqual(peekers.users(in: "c1"), ["u1"])
        XCTAssertEqual(peekers.users(in: "c2"), [])
    }

    func test_startedAgain_isARenewal_notASecondPeeker() {
        let peekers = ConversationPeekers()
            .applying(.started(peek("u1", "c1")), at: start)
            .applying(.started(peek("u1", "c1")), at: start.addingTimeInterval(20))

        XCTAssertEqual(peekers.users(in: "c1"), ["u1"])
        XCTAssertEqual(peekers.nextExpiry, start.addingTimeInterval(20 + ConversationPeekingTiming.clientExpiry))
    }

    func test_stopped_removesOnlyThatPeeker() {
        let peekers = ConversationPeekers()
            .applying(.started(peek("u1", "c1")), at: start)
            .applying(.started(peek("u2", "c1")), at: start)
            .applying(.stopped(peek("u1", "c1")), at: start)

        XCTAssertEqual(peekers.users(in: "c1"), ["u2"])
    }

    func test_stopped_forSomeoneNeverShown_changesNothing() {
        let peekers = ConversationPeekers().applying(.started(peek("u1", "c1")), at: start)

        XCTAssertEqual(peekers.applying(.stopped(peek("inconnu", "c1")), at: start), peekers)
        XCTAssertEqual(peekers.applying(.stopped(peek("inconnu", "c9")), at: start), peekers)
    }

    func test_snapshot_replacesTheListOfThatConversationOnly() {
        let peekers = ConversationPeekers()
            .applying(.started(peek("u1", "c1")), at: start)
            .applying(.started(peek("u9", "c2")), at: start)
            .applying(.snapshot(snapshot("c1", ["u2", "u3"])), at: start)

        XCTAssertEqual(peekers.users(in: "c1"), ["u2", "u3"])
        XCTAssertEqual(peekers.users(in: "c2"), ["u9"])
    }

    // MARK: - « Est dans la conversation » l'emporte, quel que soit l'ordre

    func test_opening_removesThePeek() {
        let peekers = ConversationPeekers()
            .applying(.started(peek("u1", "c1")), at: start)
            .noting(.arrived(view("u1", "c1")))

        XCTAssertEqual(peekers.users(in: "c1"), [])
    }

    func test_viewingSnapshot_removesThePeekOfWhoeverItNames() {
        let peekers = ConversationPeekers()
            .applying(.snapshot(snapshot("c1", ["u1", "u2"])), at: start)
            .noting(.snapshot(ConversationViewingSnapshot(conversationId: "c1", userIds: ["u1"])))

        XCTAssertEqual(peekers.users(in: "c1"), ["u2"])
    }

    func test_aPeekHeardWhileThePeerIsThere_isNotShown_snapshotIncluded() {
        let there = ConversationPeekers().noting(.arrived(view("u1", "c1")))

        XCTAssertEqual(there.applying(.started(peek("u1", "c1")), at: start).users(in: "c1"), [])
        XCTAssertEqual(there.applying(.snapshot(snapshot("c1", ["u1", "u2"])), at: start).users(in: "c1"), ["u2"])
        XCTAssertEqual(there.applying(.started(peek("u1", "c2")), at: start).users(in: "c2"), ["u1"],
                       "être dans une conversation n'éteint pas l'épiage d'une autre")
    }

    func test_afterLeaving_thePeerCanPeekAgain() {
        let peekers = ConversationPeekers()
            .noting(.arrived(view("u1", "c1")))
            .noting(.left(view("u1", "c1")))
            .applying(.started(peek("u1", "c1")), at: start)

        XCTAssertEqual(peekers.users(in: "c1"), ["u1"])
    }

    /// Sortis de la room, nous n'entendons plus `viewing:stop` (#26268) : garder « il y est » éteindrait 👀 pour
    /// toujours. L'épiage déjà affiché, lui, reste : `peeking:*` continue d'arriver.
    func test_leavingTheRoom_forgetsWhoWasThere_notWhoPeeks() {
        let peekers = ConversationPeekers()
            .noting(.arrived(view("u1", "c1")))
            .applying(.started(peek("u2", "c1")), at: start)
            .leavingRoom(of: "c1")
            .applying(.started(peek("u1", "c1")), at: start)

        XCTAssertEqual(peekers.users(in: "c1"), ["u1", "u2"])
    }

    func test_newSession_forgetsEverything() {
        let peekers = ConversationPeekers()
            .noting(.arrived(view("u1", "c1")))
            .applying(.started(peek("u2", "c1")), at: start)
            .noting(.sessionStarted)

        XCTAssertEqual(peekers, ConversationPeekers())
    }

    // MARK: - Le silence

    func test_expiry_isTheContractDelay() {
        XCTAssertEqual(ConversationPeekingTiming.clientExpiry, 45)
        XCTAssertEqual(ConversationPeekingTiming.renewal, 10)
    }

    func test_expiring_dropsOnlyTheSilentPeekers() {
        let peekers = ConversationPeekers()
            .applying(.started(peek("muet", "c1")), at: start)
            .applying(.started(peek("vivant", "c1")), at: start.addingTimeInterval(30))

        XCTAssertEqual(peekers.expiring(at: start.addingTimeInterval(44)).users(in: "c1"), ["muet", "vivant"])
        XCTAssertEqual(peekers.expiring(at: start.addingTimeInterval(45)).users(in: "c1"), ["vivant"])
        XCTAssertEqual(peekers.expiring(at: start.addingTimeInterval(75)).users(in: "c1"), [])
    }

    func test_nextExpiry_isTheEarliestSilence_andNilWithoutPeeker() {
        XCTAssertNil(ConversationPeekers().nextExpiry)
        let peekers = ConversationPeekers()
            .applying(.started(peek("u1", "c1")), at: start.addingTimeInterval(30))
            .applying(.started(peek("u2", "c2")), at: start)

        XCTAssertEqual(peekers.nextExpiry, start.addingTimeInterval(45))
    }

    // MARK: - Les routes

    private final class Registrar: SocketEventRegistering {
        private var receivers: [String: ([Any]) -> Void] = [:]
        func listen(_ event: String, _ receive: @escaping ([Any]) -> Void) { receivers[event] = receive }
        func deliver(_ event: String, _ payload: [String: Any]) { receivers[event]?([payload]) }
    }

    func test_routes_deliverTheThreeEventsOnOneChannel() async {
        let registrar = Registrar()
        registrar.install(MessageSocketRoutes.all(for: .shared))
        let conversationId = "peek-\(UUID().uuidString)"
        let delivered = expectation(description: "trois événements")
        delivered.expectedFulfillmentCount = 3
        let received = Locked<[ConversationPeekingEvent]>([])
        let subscription = MessageSocketManager.shared.conversationPeeking.sink { event in
            received.mutate { $0.append(event) }
            delivered.fulfill()
        }

        registrar.deliver("peeking:start", ["userId": "u1", "conversationId": conversationId])
        registrar.deliver("peeking:stop", ["userId": "u1", "conversationId": conversationId])
        registrar.deliver("peeking:snapshot", ["conversationId": conversationId, "userIds": ["u2"]])

        await fulfillment(of: [delivered], timeout: 2)
        subscription.cancel()
        XCTAssertEqual(Set(received.read { $0.map(String.init(describing:)) }), Set([
            ConversationPeekingEvent.started(peek("u1", conversationId)),
            .stopped(peek("u1", conversationId)),
            .snapshot(snapshot(conversationId, ["u2"])),
        ].map(String.init(describing:))))
    }
}
