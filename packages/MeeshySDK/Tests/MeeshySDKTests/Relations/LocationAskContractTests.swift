import XCTest
@testable import MeeshySDK

/// « Tu es où ? » (#23175) : le contrat lu comme la spécification du 2026-12-10 le pose — `location:asked`,
/// `location:ask-answered`, les corps montants, la notification `location_ask`, et `known` sur la carte.
final class LocationAskContractTests: XCTestCase {

    private let askId = "0123456789abcdef0123456789abcdef"

    private func decode<T: Decodable>(_ type: T.Type, _ json: String) throws -> T {
        try JSONDecoder().decode(type, from: Data(json.utf8))
    }

    private func object(_ encodable: some Encodable) throws -> [String: Any] {
        let data = try JSONEncoder().encode(encodable)
        return try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
    }

    // MARK: - location:asked

    func test_asked_decodesTheAskerAndHisPosition() throws {
        let event = try decode(LocationAsked.self, """
        {"askId":"\(askId)","askedAt":"2026-12-10T10:00:00.000Z",
         "asker":{"id":"aaaaaaaaaaaaaaaaaaaaaaaa","username":"mina","displayName":"Mina","avatar":null},
         "askerPosition":{"latitude":48.85,"longitude":2.35,"accuracy":12,"measuredAt":"2026-12-10T09:59:00.000Z"}}
        """)

        XCTAssertEqual(event.askId, askId)
        XCTAssertEqual(event.asker.name, "Mina")
        XCTAssertEqual(event.askerPosition?.latitude, 48.85)
        XCTAssertEqual(event.askerPosition?.accuracy, 12)
    }

    func test_asked_askerServedWithHisRing_carriesIt() throws {
        let event = try decode(LocationAsked.self, """
        {"askId":"\(askId)","askedAt":"2026-12-10T10:00:00.000Z",
         "asker":{"id":"aaaaaaaaaaaaaaaaaaaaaaaa","username":"mina","displayName":"Mina","avatar":null,
                  "profileDecor":{"avatarRing":{"pack":"contours-essentiels","item":"filet","origin":"builtin","contract":null}}},
         "askerPosition":null}
        """)

        XCTAssertEqual(event.asker.avatarRing, ServedProfileDecorItem(pack: "contours-essentiels", item: "filet", origin: .builtin))
    }

    func test_asked_unreadableRing_keepsTheAskWithoutRing() throws {
        let event = try decode(LocationAsked.self, """
        {"askId":"\(askId)","askedAt":"2026-12-10T10:00:00.000Z",
         "asker":{"id":"aaaaaaaaaaaaaaaaaaaaaaaa","username":"mina","profileDecor":42},"askerPosition":null}
        """)

        XCTAssertNil(event.asker.avatarRing)
        XCTAssertEqual(event.asker.name, "mina")
    }

    func test_asked_withoutPosition_staysReadable() throws {
        let event = try decode(LocationAsked.self, """
        {"askId":"\(askId)","askedAt":"2026-12-10T10:00:00.000Z",
         "asker":{"id":"aaaaaaaaaaaaaaaaaaaaaaaa","username":"mina"},"askerPosition":null,"extra":1}
        """)

        XCTAssertNil(event.askerPosition)
        XCTAssertEqual(event.asker.name, "mina")
    }

    func test_asked_withUnreadablePosition_keepsTheAskWithoutPosition() throws {
        let event = try decode(LocationAsked.self, """
        {"askId":"\(askId)","askedAt":"2026-12-10T10:00:00.000Z",
         "asker":{"id":"aaaaaaaaaaaaaaaaaaaaaaaa","username":"mina"},"askerPosition":{"latitude":120,"longitude":2}}
        """)

        XCTAssertNil(event.askerPosition, "une latitude hors du globe n'est pas une position")
    }

    func test_asked_isExpired_afterTheTtlOnly() {
        let at = Date(timeIntervalSince1970: 1_800_000_000)
        let ask = LocationAsked(askId: askId, askedAt: at, asker: LocationAsker(id: "a", username: "mina"))

        XCTAssertFalse(ask.isExpired(at: at.addingTimeInterval(LocationAskContract.askTtl - 1)))
        XCTAssertTrue(ask.isExpired(at: at.addingTimeInterval(LocationAskContract.askTtl + 1)))
    }

    // MARK: - La notification location_ask

    func test_pushUserInfo_readsTheAsk_neverAPosition() {
        let ask = LocationAsked(pushUserInfo: [
            "type": "location_ask", "askId": askId, "userId": "aaaaaaaaaaaaaaaaaaaaaaaa",
            "senderDisplayName": "Mina", "senderUsername": "mina", "senderAvatar": ""
        ])

        XCTAssertEqual(ask?.askId, askId)
        XCTAssertEqual(ask?.asker.id, "aaaaaaaaaaaaaaaaaaaaaaaa")
        XCTAssertEqual(ask?.asker.name, "Mina")
        XCTAssertNil(ask?.asker.avatar)
        XCTAssertNil(ask?.askerPosition)
    }

    func test_pushUserInfo_otherType_isNil() {
        XCTAssertNil(LocationAsked(pushUserInfo: ["type": "device_battery_ask", "askId": askId, "userId": "a"]))
        XCTAssertNil(LocationAsked(pushUserInfo: ["type": "location_ask", "userId": "a"]))
    }

    // MARK: - location:ask-answered

    func test_answered_yes_carriesThePosition() throws {
        let event = try decode(LocationAskAnswered.self, """
        {"askId":"\(askId)","userId":"bbbbbbbbbbbbbbbbbbbbbbbb","answer":"yes",
         "position":{"latitude":45.76,"longitude":4.83,"measuredAt":"2026-12-10T10:01:00.000Z"},
         "answeredAt":"2026-12-10T10:01:05.000Z"}
        """)

        XCTAssertEqual(event.answer, .yes)
        XCTAssertEqual(event.position?.longitude, 4.83)
        XCTAssertNil(event.position?.accuracy)
    }

    func test_answered_no_hasNoPosition() throws {
        let event = try decode(LocationAskAnswered.self, """
        {"askId":"\(askId)","userId":"bbbbbbbbbbbbbbbbbbbbbbbb","answer":"no","answeredAt":"2026-12-10T10:01:05.000Z"}
        """)

        XCTAssertEqual(event.answer, .no)
        XCTAssertNil(event.position)
    }

    func test_answered_unknownAnswer_isRefused() {
        XCTAssertThrowsError(try decode(LocationAskAnswered.self, """
        {"askId":"\(askId)","userId":"b","answer":"maybe"}
        """))
    }

    // MARK: - Les corps montants

    func test_askBody_withoutOwn_omitsTheKey() throws {
        XCTAssertTrue(try object(LocationAskBody(own: nil)).isEmpty)
        XCTAssertEqual(LocationAskBody(own: nil).socketPayload(userId: "u1").keys.sorted(), ["userId"])
    }

    func test_askBody_withOwn_carriesTheExactPositionAndItsInstant() throws {
        let measured = Date(timeIntervalSince1970: 1_800_000_000)
        let own = try XCTUnwrap(LocationAskPosition(latitude: 48.8566, longitude: 2.3522, accuracy: 8, measuredAt: measured))
        let body = try object(LocationAskBody(own: own))
        let sent = try XCTUnwrap(body["own"] as? [String: Any])

        XCTAssertEqual(sent["latitude"] as? Double, 48.8566)
        XCTAssertEqual(sent["longitude"] as? Double, 2.3522)
        XCTAssertEqual(sent["accuracy"] as? Double, 8)
        XCTAssertEqual((sent["measuredAt"] as? String).flatMap(WireDate.date(from:)), measured)
        let socket = LocationAskBody(own: own).socketPayload(userId: "u1")
        XCTAssertEqual(socket["userId"] as? String, "u1")
        XCTAssertNotNil(socket["own"] as? [String: Any])
    }

    func test_answerBody_yes_carriesThePosition_noCarriesNone() throws {
        let position = try XCTUnwrap(LocationAskPosition(latitude: 1, longitude: 2, accuracy: nil, measuredAt: Date()))
        let yes = try object(LocationAskAnswerBody(answer: .yes, position: position))
        let no = try object(LocationAskAnswerBody(answer: .no, position: position))

        XCTAssertEqual(yes["answer"] as? String, "yes")
        XCTAssertNotNil(yes["position"])
        XCTAssertEqual(no["answer"] as? String, "no")
        XCTAssertNil(no["position"], "« Non » n'emporte jamais de position")
        XCTAssertNil(LocationAskAnswerBody(answer: .no, position: position).socketPayload(askId: askId)["position"])
    }

    func test_position_outOfTheGlobe_doesNotExist() {
        XCTAssertNil(LocationAskPosition(latitude: 91, longitude: 0, accuracy: nil, measuredAt: Date()))
        XCTAssertNil(LocationAskPosition(latitude: 0, longitude: -181, accuracy: nil, measuredAt: Date()))
        XCTAssertNil(LocationAskPosition(latitude: 0, longitude: 0, accuracy: 200_000, measuredAt: Date())?.accuracy,
                     "une précision hors bornes se retire, la position reste")
    }

    // MARK: - Les refus

    func test_askOutcome_readsTheCodes() {
        XCTAssertEqual(LocationAskOutcome.refused(code: LocationAskErrorCode.tooSoon, statusCode: 429), .tooSoon)
        XCTAssertEqual(LocationAskOutcome.refused(code: LocationAskErrorCode.forbidden, statusCode: 403), .forbidden)
        XCTAssertEqual(LocationAskOutcome.refused(code: nil, statusCode: 429), .tooSoon)
        XCTAssertEqual(LocationAskOutcome.refused(code: nil, statusCode: 403), .forbidden)
        XCTAssertEqual(LocationAskOutcome.refused(code: nil, statusCode: 500), .failed)
    }

    func test_answerOutcome_readsTheCodes() {
        XCTAssertEqual(LocationAskAnswerOutcome.refused(code: LocationAskErrorCode.askGone, statusCode: 410), .gone)
        XCTAssertEqual(LocationAskAnswerOutcome.refused(code: "ASK_GONE", statusCode: 410), .gone)
        XCTAssertEqual(LocationAskAnswerOutcome.refused(code: nil, statusCode: 410), .gone)
        XCTAssertEqual(LocationAskAnswerOutcome.refused(code: LocationAskErrorCode.invalid, statusCode: 400), .invalid)
        XCTAssertEqual(LocationAskAnswerOutcome.refused(code: nil, statusCode: 500), .failed)
    }

    // MARK: - La dernière position connue sur la carte

    func test_snapshot_withKnown_decodesEachLastKnownPosition() throws {
        let snapshot = try decode(SharedLocationSnapshot.self, """
        {"items":[],"known":[
          {"userId":"u1","latitude":48.85,"longitude":2.35,"accuracy":10,"at":"2026-12-10T08:00:00.000Z"},
          {"userId":"u2","latitude":"x","longitude":2,"at":"2026-12-10T08:00:00.000Z"},
          {"userId":"u3","latitude":45.7,"longitude":4.8,"at":"2026-12-10T07:00:00.000Z"}]}
        """)

        XCTAssertEqual(snapshot.known.map(\.userId), ["u1", "u3"], "un élément illisible est écarté, pas le rattrapage")
        XCTAssertEqual(snapshot.known.first?.accuracy, 10)
        XCTAssertEqual(snapshot.known.first?.at, WireDate.date(from: "2026-12-10T08:00:00.000Z"))
    }

    func test_snapshot_withoutKnown_decodesAsBefore() throws {
        let snapshot = try decode(SharedLocationSnapshot.self, #"{"items":[]}"#)

        XCTAssertTrue(snapshot.known.isEmpty, "un serveur antérieur ne sert pas `known` : rien ne change")
    }

    func test_snapshot_knownOfAPersonSharingLive_isDropped() throws {
        let snapshot = try decode(SharedLocationSnapshot.self, """
        {"items":[{"userId":"u1","latitude":48.85,"longitude":2.35,"precision":"exact","radiusMeters":10,
                   "updatedAt":"2026-12-10T10:00:00.000Z","expiresAt":"2099-12-10T11:00:00.000Z"}],
         "known":[{"userId":"u1","latitude":40,"longitude":2,"at":"2026-12-10T08:00:00.000Z"},
                  {"userId":"u2","latitude":41,"longitude":3,"at":"2026-12-10T08:00:00.000Z"}]}
        """)

        XCTAssertEqual(snapshot.known.map(\.userId), ["u2"], "la position la plus vivante gagne")
    }

    func test_known_fromAnAnswer_isThePositionAtItsInstant() throws {
        let measured = Date(timeIntervalSince1970: 1_800_000_000)
        let position = try XCTUnwrap(LocationAskPosition(latitude: 1, longitude: 2, accuracy: 5, measuredAt: measured))

        let known = LocationKnownPosition(userId: "u9", position: position)

        XCTAssertEqual(known, LocationKnownPosition(userId: "u9", latitude: 1, longitude: 2, accuracy: 5, at: measured))
    }
}
