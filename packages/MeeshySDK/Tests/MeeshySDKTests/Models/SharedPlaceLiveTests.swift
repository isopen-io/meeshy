import XCTest
@testable import MeeshySDK

/// #24831 — la carte d'un partage EN DIRECT : la fenêtre se lit depuis `metadata.liveLocation` (#24830), se garde
/// avec le lieu, et repart à l'envoi sous la clé `liveLocation`, à côté de `location`.
final class SharedPlaceLiveTests: XCTestCase {

    private func decodeMessage(_ json: String) throws -> APIMessage {
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .iso8601
        return try decoder.decode(APIMessage.self, from: Data(json.utf8))
    }

    private func message(location: String?, metadata: String?, kind: String? = nil) -> String {
        var fields = [
            "\"id\":\"m1\"", "\"conversationId\":\"c1\"", "\"senderId\":\"u1\"", "\"content\":\"\"",
            "\"createdAt\":\"2026-12-19T10:00:00Z\""
        ]
        if let location { fields.append("\"location\":\(location)") }
        if let metadata { fields.append("\"metadata\":\(metadata)") }
        if let kind { fields.append("\"locationKind\":\(kind)") }
        return "{\(fields.joined(separator: ","))}"
    }

    private let place = "{\"latitude\":48.85,\"longitude\":2.35}"

    // MARK: - Lecture

    func test_decode_mergesMetadataLiveLocationIntoThePlace() throws {
        let json = message(location: place, metadata: """
        {"liveLocation":{"durationMinutes":60,"startedAt":"2026-12-19T10:00:00.000Z","expiresAt":"2026-12-19T11:00:00.000Z"}}
        """)

        let live = try XCTUnwrap(try decodeMessage(json).location?.live)

        XCTAssertEqual(live.durationMinutes, 60)
        XCTAssertEqual(live.expiresAt, "2026-12-19T11:00:00.000Z")
    }

    func test_decode_malformedLiveLocation_keepsThePlace() throws {
        let json = message(location: place, metadata: "{\"liveLocation\":{\"durationMinutes\":\"une heure\"}}")

        let decoded = try XCTUnwrap(try decodeMessage(json).location)

        XCTAssertEqual(decoded.latitude, 48.85, accuracy: 0.0001)
        XCTAssertNil(decoded.live)
    }

    func test_decode_liveLocationWithoutPlace_givesNoLocation() throws {
        let json = message(location: nil, metadata: "{\"liveLocation\":{\"durationMinutes\":60}}")

        XCTAssertNil(try decodeMessage(json).location)
    }

    func test_decode_fixedPlace_hasNoLiveWindow() throws {
        XCTAssertNil(try decodeMessage(message(location: place, metadata: nil)).location?.live)
    }

    // MARK: - Fixe ou en direct, quand la charge n'a pas la fiche du message (#26614)

    func test_decode_placeWithoutItsSheet_isNotProvenFixed() throws {
        let decoded = try XCTUnwrap(try decodeMessage(message(location: place, metadata: nil)).location)

        XCTAssertEqual(decoded.hint, .unread)
        XCTAssertFalse(decoded.isFixed)
    }

    func test_decode_servedKind_settlesAPlaceWithoutItsSheet() throws {
        let fixed = try XCTUnwrap(try decodeMessage(message(location: place, metadata: nil, kind: "\"fixed\"")).location)
        let live = try XCTUnwrap(try decodeMessage(message(location: place, metadata: nil, kind: "\"live\"")).location)

        XCTAssertTrue(fixed.isFixed)
        XCTAssertEqual(live.hint, .live)
        XCTAssertFalse(live.isFixed)
    }

    func test_decode_aKindThisVersionDoesNotKnow_provesNothing() throws {
        for kind in ["\"route\"", "null", "3"] {
            let decoded = try XCTUnwrap(try decodeMessage(message(location: place, metadata: nil, kind: kind)).location)
            XCTAssertEqual(decoded.hint, .unread, kind)
        }
    }

    func test_decode_theSheetSettlesThePlace() throws {
        let fixed = try XCTUnwrap(try decodeMessage(message(location: place, metadata: "{\"location\":\(place)}")).location)
        let live = try XCTUnwrap(try decodeMessage(message(location: place, metadata: """
        {"liveLocation":{"durationMinutes":60}}
        """, kind: "\"live\"")).location)
        let unreadable = try XCTUnwrap(try decodeMessage(message(location: place, metadata: """
        {"liveLocation":{"durationMinutes":"une heure"}}
        """)).location)

        XCTAssertTrue(fixed.isFixed)
        XCTAssertEqual(live.live?.durationMinutes, 60)
        XCTAssertNil(live.hint, "la fenêtre lue dit déjà tout")
        XCTAssertFalse(unreadable.isFixed, "une fenêtre illisible reste celle d'un partage en direct")
    }

    func test_aPlaceChosenHere_isFixed() {
        XCTAssertTrue(SharedPlace(latitude: 1, longitude: 2).isFixed)
        XCTAssertFalse(SharedPlace(latitude: 1, longitude: 2, live: SharedPlaceLive(durationMinutes: 15)).isFixed)
    }

    /// Un lieu rangé par une version d'avant n'a pas la clé : il se relit comme hier. Celui d'un message exige en plus
    /// sa preuve (`MessagePlaceKindPersistenceTests`).
    func test_cacheRoundTrip_keepsTheHint_andReadsARowWrittenBefore() throws {
        let unread = SharedPlace(latitude: 1, longitude: 2, hint: .unread)

        let restored = try JSONDecoder().decode(SharedPlace.self, from: JSONEncoder().encode(unread))
        let before = try JSONDecoder().decode(SharedPlace.self, from: Data(place.utf8))

        XCTAssertEqual(restored, unread)
        XCTAssertTrue(before.isFixed)
    }

    func test_cacheRoundTrip_keepsTheLiveWindow() throws {
        let original = SharedPlace(latitude: 1, longitude: 2,
                                   live: SharedPlaceLive(durationMinutes: 15, expiresAt: "2026-12-19T10:15:00Z"))

        let restored = try JSONDecoder().decode(SharedPlace.self, from: JSONEncoder().encode(original))

        XCTAssertEqual(restored, original)
    }

    // MARK: - Loi de la fenêtre

    func test_init_clampsTheDurationToTheGatewayBounds() {
        XCTAssertEqual(SharedPlaceLive(durationMinutes: 0).durationMinutes, 1)
        XCTAssertEqual(SharedPlaceLive(durationMinutes: 10_000).durationMinutes, SharedPlaceLive.maxMinutes)
    }

    func test_expiry_prefersTheServedDeadline() {
        let sentAt = Date(timeIntervalSince1970: 0)
        let live = SharedPlaceLive(durationMinutes: 60, expiresAt: "1970-01-01T00:30:00.000Z")

        XCTAssertEqual(live.expiry(sentAt: sentAt), Date(timeIntervalSince1970: 1_800))
    }

    func test_expiry_withoutServedDeadline_countsTheDurationFromTheSend() {
        let sentAt = Date(timeIntervalSince1970: 1_000)

        XCTAssertEqual(SharedPlaceLive(durationMinutes: 15).expiry(sentAt: sentAt),
                       Date(timeIntervalSince1970: 1_900))
    }

    func test_state_isLiveUntilTheDeadline_thenEnded() {
        let sentAt = Date(timeIntervalSince1970: 0)
        let live = SharedPlaceLive(durationMinutes: 15)
        let deadline = Date(timeIntervalSince1970: 900)

        XCTAssertEqual(live.state(sentAt: sentAt, now: Date(timeIntervalSince1970: 899)), .live(until: deadline))
        XCTAssertEqual(live.state(sentAt: sentAt, now: deadline), .ended)
    }

    // MARK: - Envoi

    private func encodedJSON(_ request: SendMessageRequest) throws -> [String: Any] {
        let data = try JSONEncoder().encode(request)
        return try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
    }

    func test_sendRequest_liveLocation_carriesTheDurationBesideTheLocation() throws {
        let request = SendMessageRequest(
            content: nil,
            location: SharedPlace(latitude: 1, longitude: 2, live: SharedPlaceLive(durationMinutes: 60)))

        let json = try encodedJSON(request)
        let live = try XCTUnwrap(json["liveLocation"] as? [String: Any])

        XCTAssertEqual(live["durationMinutes"] as? Int, 60)
        XCTAssertEqual(Set(live.keys), ["durationMinutes"], "la passerelle écrit seule l'échéance")
    }

    func test_sendRequest_fixedPlace_omitsLiveLocation() throws {
        let json = try encodedJSON(SendMessageRequest(content: nil, location: SharedPlace(latitude: 1, longitude: 2)))

        XCTAssertFalse(json.keys.contains("liveLocation"))
    }

    func test_socketFields_liveLocation_mirrorTheRestBody() {
        let live = SharedPlace(latitude: 1, longitude: 2, live: SharedPlaceLive(durationMinutes: 480))
        let fields = SocketMessageFields.liveLocation(live)

        XCTAssertEqual(fields?["durationMinutes"] as? Int, 480)
        XCTAssertNil(SocketMessageFields.liveLocation(SharedPlace(latitude: 1, longitude: 2)))
    }

    func test_socketLocationFields_doNotCarryTheLiveWindow() {
        let live = SharedPlace(latitude: 1, longitude: 2, live: SharedPlaceLive(durationMinutes: 60))

        XCTAssertNil(SocketMessageFields.location(live)["live"])
    }

    func test_socketPlaceFields_addLiveLocationOnlyForALiveCard() {
        let live = SocketMessageFields.placeFields(
            SharedPlace(latitude: 1, longitude: 2, live: SharedPlaceLive(durationMinutes: 60)))
        let fixed = SocketMessageFields.placeFields(SharedPlace(latitude: 1, longitude: 2))

        XCTAssertEqual(Set(live.keys), ["location", "liveLocation"])
        XCTAssertEqual(Set(fixed.keys), ["location"])
    }
}
