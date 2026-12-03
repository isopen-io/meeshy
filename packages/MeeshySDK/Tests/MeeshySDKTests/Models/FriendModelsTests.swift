import XCTest
@testable import MeeshySDK

final class FriendModelsTests: XCTestCase {

    private func makeDecoder() -> JSONDecoder {
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .custom { decoder in
            let container = try decoder.singleValueContainer()
            let dateString = try container.decode(String.self)
            let formatter = ISO8601DateFormatter()
            formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
            if let date = formatter.date(from: dateString) { return date }
            formatter.formatOptions = [.withInternetDateTime]
            if let date = formatter.date(from: dateString) { return date }
            throw DecodingError.dataCorruptedError(in: container, debugDescription: "Invalid date: \(dateString)")
        }
        return decoder
    }

    // MARK: - FriendRequest

    func test_friendRequest_decodeWithNestedUsers_populatesAllFields() throws {
        let json = """
        {
            "id": "fr1",
            "senderId": "user1",
            "receiverId": "user2",
            "message": "Let's connect!",
            "status": "pending",
            "sender": {
                "id": "user1",
                "username": "alice",
                "firstName": "Alice",
                "lastName": "Wonderland",
                "displayName": "Alice W",
                "avatar": "https://img.test/alice.png",
                "isOnline": true,
                "lastActiveAt": "2026-01-15T10:30:00.000Z"
            },
            "receiver": {
                "id": "user2",
                "username": "bob",
                "firstName": null,
                "lastName": null,
                "displayName": null,
                "avatar": null,
                "isOnline": false,
                "lastActiveAt": null
            },
            "createdAt": "2026-01-15T10:30:00.000Z",
            "updatedAt": "2026-01-15T11:00:00.000Z"
        }
        """.data(using: .utf8)!

        let request = try makeDecoder().decode(FriendRequest.self, from: json)
        XCTAssertEqual(request.id, "fr1")
        XCTAssertEqual(request.senderId, "user1")
        XCTAssertEqual(request.receiverId, "user2")
        XCTAssertEqual(request.message, "Let's connect!")
        XCTAssertEqual(request.status, "pending")
        XCTAssertNotNil(request.sender)
        XCTAssertNotNil(request.receiver)
        XCTAssertNotNil(request.createdAt)
        XCTAssertNotNil(request.updatedAt)
    }

    func test_friendRequest_decodeWithoutMessage_optionalsAreNil() throws {
        let json = """
        {
            "id": "fr2",
            "senderId": "user3",
            "receiverId": "user4",
            "message": null,
            "status": "accepted",
            "createdAt": "2026-01-15T10:30:00.000Z"
        }
        """.data(using: .utf8)!

        let request = try makeDecoder().decode(FriendRequest.self, from: json)
        XCTAssertNil(request.message)
        XCTAssertEqual(request.status, "accepted")
        XCTAssertNil(request.sender)
        XCTAssertNil(request.receiver)
    }

    // MARK: - FriendRequestUser

    func test_friendRequestUser_name_prefersDisplayName() throws {
        let json = """
        {"id":"u1","username":"alice","firstName":"Alice","lastName":"W","displayName":"Alice Wonderland","avatar":null}
        """.data(using: .utf8)!

        let user = try makeDecoder().decode(FriendRequestUser.self, from: json)
        XCTAssertEqual(user.name, "Alice Wonderland")
    }

    func test_friendRequestUser_nameWithoutDisplayName_fallsBackToFirstAndLastName() throws {
        let json = """
        {"id":"u2","username":"bob","firstName":"Bob","lastName":"Smith","displayName":null,"avatar":null}
        """.data(using: .utf8)!

        let user = try makeDecoder().decode(FriendRequestUser.self, from: json)
        XCTAssertEqual(user.name, "Bob Smith")
    }

    func test_friendRequestUser_nameWithoutAnyName_fallsBackToUsername() throws {
        let json = """
        {"id":"u3","username":"charlie","firstName":null,"lastName":null,"displayName":null,"avatar":null}
        """.data(using: .utf8)!

        let user = try makeDecoder().decode(FriendRequestUser.self, from: json)
        XCTAssertEqual(user.name, "charlie")
    }

    func test_friendRequestUser_nameWithOnlyFirstName_returnsFirstName() throws {
        let json = """
        {"id":"u4","username":"delta","firstName":"Delta","lastName":null,"displayName":null,"avatar":null}
        """.data(using: .utf8)!

        let user = try makeDecoder().decode(FriendRequestUser.self, from: json)
        XCTAssertEqual(user.name, "Delta")
    }

    // MARK: - SendFriendRequest

    func test_sendFriendRequest_encode_includesReceiverIdAndMessage() throws {
        let request = SendFriendRequest(receiverId: "user42", message: "Hey!")
        let data = try JSONEncoder().encode(request)
        let dict = try JSONSerialization.jsonObject(with: data) as! [String: Any]

        XCTAssertEqual(dict["receiverId"] as? String, "user42")
        XCTAssertEqual(dict["message"] as? String, "Hey!")
    }

    func test_sendFriendRequest_encodeWithNilMessage_omitsOrNullsMessage() throws {
        let request = SendFriendRequest(receiverId: "user43")
        let data = try JSONEncoder().encode(request)
        let dict = try JSONSerialization.jsonObject(with: data) as! [String: Any]

        XCTAssertEqual(dict["receiverId"] as? String, "user43")
        let messageIsAbsentOrNull = dict["message"] == nil || dict["message"] is NSNull
        XCTAssertTrue(messageIsAbsentOrNull)
    }

    // MARK: - RespondFriendRequest

    func test_respondFriendRequest_accepted_encodesStatusAccepted() throws {
        let response = RespondFriendRequest(accepted: true)
        let data = try JSONEncoder().encode(response)
        let dict = try JSONSerialization.jsonObject(with: data) as! [String: Any]

        XCTAssertEqual(dict["status"] as? String, "accepted")
    }

    func test_respondFriendRequest_rejected_encodesStatusRejected() throws {
        let response = RespondFriendRequest(accepted: false)
        let data = try JSONEncoder().encode(response)
        let dict = try JSONSerialization.jsonObject(with: data) as! [String: Any]

        XCTAssertEqual(dict["status"] as? String, "rejected")
    }

    // MARK: - Nom personnel d'un contact (#21418)

    private func decodeParty(_ json: String) throws -> FriendRequestUser {
        try makeDecoder().decode(FriendRequestUser.self, from: Data(json.utf8))
    }

    func test_friendRequestUser_decodeWithContactName_keepsTheReadersName() throws {
        let party = try decodeParty(#"{"id":"u1","username":"alice","displayName":"Alice W","contactName":"Tata Alice"}"#)

        XCTAssertEqual(party.contactName, "Tata Alice")
        XCTAssertEqual(party.shownName, "Tata Alice")
        XCTAssertEqual(party.name, "Alice W", "le nom de profil reste lisible à côté")
    }

    func test_friendRequestUser_decodeWithoutContactName_fallsBackToProfileName() throws {
        let party = try decodeParty(#"{"id":"u1","username":"alice","displayName":"Alice W"}"#)

        XCTAssertNil(party.contactName)
        XCTAssertEqual(party.shownName, "Alice W")
    }

    func test_friendRequestUser_decodeWithNullContactName_fallsBackToProfileName() throws {
        let party = try decodeParty(#"{"id":"u1","username":"alice","displayName":null,"contactName":null}"#)

        XCTAssertNil(party.contactName)
        XCTAssertEqual(party.shownName, "alice")
    }

    func test_friendRequestUser_encodeThenDecode_keepsContactName() throws {
        let party = FriendRequestUser(id: "u1", username: "alice", contactName: "Tata Alice")

        let decoded = try JSONDecoder().decode(FriendRequestUser.self, from: JSONEncoder().encode(party))

        XCTAssertEqual(decoded.contactName, "Tata Alice")
    }

    func test_friendRequestUser_equality_differentContactName_isNotEqual() {
        let party = FriendRequestUser(id: "u1", username: "alice")

        XCTAssertNotEqual(party, party.withContactName("Tata Alice"))
    }

    func test_withContactName_nil_clearsOnlyTheContactName() {
        let party = FriendRequestUser(
            id: "u1", username: "alice", displayName: "Alice W", avatar: "https://img.test/a.png",
            isOnline: true, contactName: "Tata Alice"
        )

        let cleared = party.withContactName(nil)

        XCTAssertNil(cleared.contactName)
        XCTAssertEqual(cleared.shownName, "Alice W")
        XCTAssertEqual(cleared.avatar, "https://img.test/a.png")
        XCTAssertEqual(cleared.isOnline, true)
    }

    func test_contactDisplayName_resolve_blankContactName_showsProfileName() {
        XCTAssertEqual(ContactDisplayName.resolve(contactName: "  \n ", profileName: "Alice W"), "Alice W")
        XCTAssertEqual(ContactDisplayName.resolve(contactName: "", profileName: "Alice W"), "Alice W")
        XCTAssertEqual(ContactDisplayName.resolve(contactName: nil, profileName: "Alice W"), "Alice W")
    }

    func test_contactDisplayName_resolve_paddedContactName_showsItTrimmed() {
        XCTAssertEqual(ContactDisplayName.resolve(contactName: "  Tata Alice ", profileName: "Alice W"), "Tata Alice")
    }

    func test_contactDisplayName_normalized_blankInput_isNil() {
        XCTAssertNil(ContactDisplayName.normalized(""))
        XCTAssertNil(ContactDisplayName.normalized("   \n"))
    }

    func test_contactDisplayName_normalized_overlongInput_isBoundedToTheServerLimit() throws {
        let bounded = try XCTUnwrap(ContactDisplayName.normalized(String(repeating: "a", count: 120)))

        XCTAssertEqual(bounded.utf16.count, ContactDisplayName.maxLength)
    }

    func test_contactDisplayName_draft_withoutContactName_isEmpty() {
        XCTAssertEqual(ContactDisplayName.draft(contactName: nil), "")
        XCTAssertEqual(ContactDisplayName.draft(contactName: "  "), "")
    }

    func test_contactDisplayName_draft_withContactName_isThatName() {
        XCTAssertEqual(ContactDisplayName.draft(contactName: " Tata Alice "), "Tata Alice")
    }

    func test_contactDisplayName_submission_blankInputWithCurrentName_sendsNil() {
        XCTAssertEqual(ContactDisplayName.submission(input: "  ", current: "Tata Alice"), .send(nil))
    }

    func test_contactDisplayName_submission_blankInputWithoutCurrentName_isUnchanged() {
        XCTAssertEqual(ContactDisplayName.submission(input: "", current: nil), .unchanged)
    }

    func test_contactDisplayName_submission_sameNameOncePadded_isUnchanged() {
        XCTAssertEqual(ContactDisplayName.submission(input: " Tata Alice ", current: "Tata Alice"), .unchanged)
    }

    func test_contactDisplayName_submission_newName_sendsItNormalized() {
        XCTAssertEqual(ContactDisplayName.submission(input: " Alice W ", current: nil), .send("Alice W"))
        XCTAssertEqual(ContactDisplayName.submission(input: "Tatie", current: "Tata Alice"), .send("Tatie"))
    }

    // MARK: - Le nom personnel servi avec la fiche (`?expand=relation`)

    private func servedProfile(_ extra: String) throws -> PublicProfile {
        try JSONDecoder().decode(PublicProfile.self, from: Data(#"{"id":"u1","username":"alice"\#(extra)}"#.utf8))
    }

    func test_publicProfile_decodeWithContactName_servesItTrimmed() throws {
        let profile = try servedProfile(#","relation":"friend","contactName":" Tata Alice ""#)

        XCTAssertEqual(profile.contactName, "Tata Alice")
        XCTAssertTrue(profile.servesContactName)
    }

    func test_publicProfile_decodeWithNullContactName_servesNoName() throws {
        let profile = try servedProfile(#","contactName":null"#)

        XCTAssertNil(profile.contactName)
        XCTAssertTrue(profile.servesContactName, "null est une réponse : aucun nom personnel")
    }

    func test_publicProfile_decodeWithoutContactNameKey_servesNothing() throws {
        let profile = try servedProfile("")

        XCTAssertNil(profile.contactName)
        XCTAssertFalse(profile.servesContactName, "clé absente : le serveur n'a rien résolu")
    }

    func test_publicProfile_decodeWithUnreadableContactName_keepsTheProfile() throws {
        let profile = try servedProfile(#","contactName":42"#)

        XCTAssertNil(profile.contactName)
        XCTAssertEqual(profile.user.id, "u1")
    }

    func test_contactNameUpdate_encodeWithNilName_sendsAnExplicitNull() throws {
        let body = try JSONEncoder().encode(ContactNameUpdate(name: nil))

        XCTAssertEqual(String(decoding: body, as: UTF8.self), #"{"name":null}"#)
    }

    func test_contactNameUpdate_encodeWithName_sendsTheName() throws {
        let body = try JSONEncoder().encode(ContactNameUpdate(name: "X"))

        XCTAssertEqual(String(decoding: body, as: UTF8.self), #"{"name":"X"}"#)
    }

    func test_contactNameResult_decodeWithNullContactName_isNil() throws {
        let result = try JSONDecoder().decode(ContactNameResult.self, from: Data(#"{"userId":"u1","contactName":null}"#.utf8))

        XCTAssertEqual(result, ContactNameResult(userId: "u1", contactName: nil))
    }
}
