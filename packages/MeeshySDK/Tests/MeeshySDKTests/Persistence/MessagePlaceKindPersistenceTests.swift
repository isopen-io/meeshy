import XCTest
import GRDB
@testable import MeeshySDK

/// #26614 — un lieu reçu sans la fiche de son message reste « peut-être en direct » en base jusqu'à la lecture qui
/// tranche, et une charge qui ne dit rien n'efface pas ce qu'une lecture a déjà dit.
final class MessagePlaceKindPersistenceTests: XCTestCase {

    private var actor: MessagePersistenceActor!
    private var queue: DatabaseQueue!

    override func setUp() async throws {
        queue = try DatabaseQueue()
        try MessageDatabaseMigrations.runAll(on: queue)
        actor = MessagePersistenceActor(dbWriter: queue)
    }

    private static let place = ["latitude": 48.85, "longitude": 2.35]

    private func upsert(metadata: [String: Any]? = nil, kind: String? = nil) async throws {
        var json: [String: Any] = [
            "id": "srv_place", "conversationId": "conv_place", "senderId": "sender_1", "content": "", "messageType": "location",
            "createdAt": "2026-12-27T10:00:00.000Z", "updatedAt": "2026-12-27T10:00:00.000Z", "location": Self.place
        ]
        if let metadata { json["metadata"] = metadata }
        if let kind { json["locationKind"] = kind }
        let data = try JSONSerialization.data(withJSONObject: json)
        try await actor.upsertFromAPIMessages([MeeshyCoders.decoder(.api).decode(APIMessage.self, from: data)])
    }

    private func storedPlace() throws -> SharedPlace {
        let row = try XCTUnwrap(try actor.messages(for: "conv_place", limit: 10).first { $0.serverId == "srv_place" })
        return try XCTUnwrap(row.toMessage(currentUserId: "user_me").location)
    }

    func test_upsert_placeWithoutItsSheet_staysUnprovenUntilTheReadThatSettlesIt() async throws {
        try await upsert()
        XCTAssertFalse(try storedPlace().isFixed)

        try await upsert(metadata: ["location": Self.place])
        XCTAssertTrue(try storedPlace().isFixed)
    }

    func test_upsert_servedFixed_isFixedAtOnce() async throws {
        try await upsert(kind: "fixed")

        XCTAssertTrue(try storedPlace().isFixed)
    }

    func test_upsert_anEchoThatSaysNothing_keepsWhatWasRead() async throws {
        try await upsert(metadata: ["location": Self.place])
        try await upsert()
        XCTAssertTrue(try storedPlace().isFixed)

        try await upsert(metadata: ["location": Self.place, "liveLocation": ["durationMinutes": 60]])
        try await upsert()
        XCTAssertEqual(try storedPlace().live?.durationMinutes, 60)
    }

    func test_upsert_anEchoThatSaysLive_winsOverAFixedPlace_andKeepsAKnownWindow() async throws {
        try await upsert(kind: "fixed")
        try await upsert(kind: "live")
        XCTAssertFalse(try storedPlace().isFixed)

        try await upsert(metadata: ["liveLocation": ["durationMinutes": 60]])
        try await upsert(kind: "live")
        XCTAssertEqual(try storedPlace().live?.durationMinutes, 60)
    }

    /// Une version d'avant rangeait un partage en direct comme un lieu nu : un écho muet ne le dit pas fixe pour autant.
    func test_aPlaceStoredByAnEarlierVersion_waitsForTheReadThatSettlesIt() async throws {
        try await upsert(kind: "fixed")
        let bare = String(decoding: try JSONSerialization.data(withJSONObject: Self.place), as: UTF8.self)
        try await queue.write { try $0.execute(sql: "UPDATE messages SET locationJson = ?", arguments: [bare]) }
        XCTAssertEqual(try storedPlace().latitude, 48.85)
        XCTAssertFalse(try storedPlace().isFixed)

        try await upsert()
        XCTAssertFalse(try storedPlace().isFixed)

        try await upsert(metadata: ["location": Self.place])
        XCTAssertTrue(try storedPlace().isFixed)
    }

    func test_aPlaceInItsRow_comesBackAsItWas() throws {
        let places = [
            SharedPlace(latitude: 1, longitude: 2, name: "Lyon", id: "p1"),
            SharedPlace(latitude: 1, longitude: 2, hint: .live),
            SharedPlace(latitude: 1, longitude: 2, live: SharedPlaceLive(durationMinutes: 15))
        ]

        for place in places {
            let row = try XCTUnwrap(MessageRecord.encodePlace(place, id: "m1"))
            XCTAssertEqual(MessageRecord.decodePlace(row, id: "m1"), place)
        }
    }
}
