import XCTest
@testable import MeeshySDK

final class FriendSuggestionModelsTests: XCTestCase {

    private func decode<T: Decodable>(_ type: T.Type, _ json: String) throws -> T {
        try JSONDecoder().decode(type, from: Data(json.utf8))
    }

    private func suggestion(reasons: String) throws -> FriendSuggestion {
        try decode(FriendSuggestion.self, """
        {"id":"u1","username":"alice","displayName":"Alice","avatarUrl":null,"reasons":\(reasons)}
        """)
    }

    // MARK: - Décodage

    func test_response_servedPayload_decodesEveryField() throws {
        let response = try decode(FriendSuggestionsResponse.self, """
        {
            "day": "2026-12-02",
            "dailyLimit": 6,
            "refreshesAt": "2026-12-03T00:00:00.000Z",
            "suggestions": [
                {"id":"u1","username":"alice","displayName":"Alice","avatarUrl":"https://img.test/a.png",
                 "reasons":[{"kind":"mutual-friends","count":3}]},
                {"id":"u2","username":"bob","displayName":"Bob","avatarUrl":null,
                 "reasons":[{"kind":"in-your-contacts"}]}
            ]
        }
        """)

        XCTAssertEqual(response.day, "2026-12-02")
        XCTAssertEqual(response.dailyLimit, 6)
        XCTAssertEqual(response.refreshesAt, "2026-12-03T00:00:00.000Z")
        XCTAssertEqual(response.suggestions.map(\.id), ["u1", "u2"])
        XCTAssertEqual(response.suggestions[0].avatarUrl, "https://img.test/a.png")
        XCTAssertNil(response.suggestions[1].avatarUrl)
        XCTAssertEqual(response.suggestions[0].reasons, [.mutualFriends(count: 3)])
    }

    func test_reasons_everyKnownKind_decodesWithItsFields() throws {
        let decoded = try suggestion(reasons: """
        [
            {"kind":"in-your-contacts"},
            {"kind":"has-you-in-contacts"},
            {"kind":"mutual-friends","count":4},
            {"kind":"in-a-friends-contacts","count":2},
            {"kind":"close-circle-chain"},
            {"kind":"shared-community","count":1,"communityName":"Lisbonne"},
            {"kind":"shared-community","count":2,"communityName":null},
            {"kind":"shared-language","languages":["fr","pt"]}
        ]
        """)

        XCTAssertEqual(decoded.reasons, [
            .inYourContacts,
            .hasYouInContacts,
            .mutualFriends(count: 4),
            .inAFriendsContacts(count: 2),
            .closeCircleChain,
            .sharedCommunity(count: 1, communityName: "Lisbonne"),
            .sharedCommunity(count: 2, communityName: nil),
            .sharedLanguage(languages: ["fr", "pt"])
        ])
    }

    func test_reasons_unknownKind_isIgnoredAndTheOthersKept() throws {
        let decoded = try suggestion(reasons: """
        [{"kind":"same-school","count":9},{"kind":"shared-language","languages":["fr"]}]
        """)

        XCTAssertEqual(decoded.reasons, [.sharedLanguage(languages: ["fr"])])
    }

    func test_reasons_onlyUnknownKinds_keepsThePersonWithoutAReason() throws {
        let decoded = try suggestion(reasons: #"[{"kind":"same-school"}]"#)

        XCTAssertEqual(decoded.id, "u1")
        XCTAssertTrue(decoded.reasons.isEmpty)
        XCTAssertNil(decoded.primaryReason)
    }

    func test_reasons_knownKindMissingItsField_isIgnored() throws {
        let decoded = try suggestion(reasons: #"[{"kind":"mutual-friends"},{"kind":"in-your-contacts"}]"#)

        XCTAssertEqual(decoded.reasons, [.inYourContacts])
    }

    // MARK: - Raison principale

    func test_primaryReason_severalReasons_returnsTheStrongestWhateverTheOrder() throws {
        let decoded = try suggestion(reasons: """
        [
            {"kind":"shared-language","languages":["fr"]},
            {"kind":"shared-community","count":1,"communityName":"Lisbonne"},
            {"kind":"in-a-friends-contacts","count":2},
            {"kind":"mutual-friends","count":4}
        ]
        """)

        XCTAssertEqual(decoded.primaryReason, .mutualFriends(count: 4))
    }

    func test_primaryReason_friendsContactsRanksBetweenMutualFriendsAndCommunity() {
        let withCommunity = FriendSuggestion(id: "u1", username: "a", displayName: "A", reasons: [
            .sharedCommunity(count: 1, communityName: nil), .inAFriendsContacts(count: 2)
        ])
        let withMutual = FriendSuggestion(id: "u2", username: "b", displayName: "B", reasons: [
            .inAFriendsContacts(count: 2), .mutualFriends(count: 1)
        ])

        XCTAssertEqual(withCommunity.primaryReason, .inAFriendsContacts(count: 2))
        XCTAssertEqual(withMutual.primaryReason, .mutualFriends(count: 1))
    }

    func test_strength_followsTheSharedContractOrder() {
        let ordered: [FriendSuggestionReason] = [
            .inYourContacts, .hasYouInContacts, .mutualFriends(count: 1), .inAFriendsContacts(count: 1),
            .closeCircleChain, .sharedCommunity(count: 1, communityName: nil), .sharedLanguage(languages: ["fr"])
        ]

        XCTAssertEqual(ordered.map(\.strength), [0, 1, 2, 3, 4, 5, 6])
        XCTAssertEqual(ordered.map(\.kind), [
            "in-your-contacts", "has-you-in-contacts", "mutual-friends", "in-a-friends-contacts",
            "close-circle-chain", "shared-community", "shared-language"
        ])
    }

    func test_primaryReason_closeCircleChainRanksBetweenFriendsContactsAndCommunity() {
        let withCommunity = FriendSuggestion(id: "u1", username: "a", displayName: "A", reasons: [
            .sharedCommunity(count: 1, communityName: nil), .closeCircleChain
        ])
        let withFriendsContacts = FriendSuggestion(id: "u2", username: "b", displayName: "B", reasons: [
            .closeCircleChain, .inAFriendsContacts(count: 2)
        ])

        XCTAssertEqual(withCommunity.primaryReason, .closeCircleChain)
        XCTAssertEqual(withFriendsContacts.primaryReason, .inAFriendsContacts(count: 2))
    }

    // MARK: - Habillage de la carte (#21354)

    func test_card_servedDressing_decodesEveryField() throws {
        let decoded = try decode(FriendSuggestion.self, """
        {"id":"u1","username":"alice","displayName":"Alice","avatarUrl":null,
         "reasons":[{"kind":"close-circle-chain"}],
         "languages":["fr","pt"],"countryCode":"PT","bannerUrl":"https://img.test/b.png","accentColor":"#2A9D8F",
         "profileDecor":{"avatarRing":{"pack":"aurora","item":"ring-1","origin":"official","contract":"abc.json"},
                         "banner":null,"bannerFrame":{"pack":"core","item":"frame-2","origin":"builtin","contract":null}}}
        """)

        XCTAssertEqual(decoded.reasons, [.closeCircleChain])
        XCTAssertEqual(decoded.languages, ["fr", "pt"])
        XCTAssertEqual(decoded.countryCode, "PT")
        XCTAssertEqual(decoded.bannerUrl, "https://img.test/b.png")
        XCTAssertEqual(decoded.accentColor, "#2A9D8F")
        XCTAssertEqual(decoded.profileDecor.avatarRing, ServedProfileDecorItem(pack: "aurora", item: "ring-1", origin: .official, contract: "abc.json"))
        XCTAssertNil(decoded.profileDecor.banner)
        XCTAssertEqual(decoded.profileDecor.bannerFrame, ServedProfileDecorItem(pack: "core", item: "frame-2", origin: .builtin))
    }

    func test_card_olderServerWithoutDressing_decodesToEmptyValues() throws {
        let decoded = try suggestion(reasons: #"[{"kind":"in-your-contacts"}]"#)

        XCTAssertTrue(decoded.languages.isEmpty)
        XCTAssertNil(decoded.countryCode)
        XCTAssertNil(decoded.bannerUrl)
        XCTAssertNil(decoded.accentColor)
        XCTAssertEqual(decoded.profileDecor, .empty)
    }

    func test_card_nullDressing_decodesToEmptyValues() throws {
        let decoded = try decode(FriendSuggestion.self, """
        {"id":"u1","username":"alice","displayName":"Alice","avatarUrl":null,"reasons":[],
         "languages":null,"countryCode":null,"bannerUrl":null,"accentColor":null,"profileDecor":null}
        """)

        XCTAssertTrue(decoded.languages.isEmpty)
        XCTAssertNil(decoded.countryCode)
        XCTAssertNil(decoded.bannerUrl)
        XCTAssertNil(decoded.accentColor)
        XCTAssertEqual(decoded.profileDecor, .empty)
    }

    func test_card_unreadableDressing_keepsThePerson() throws {
        let decoded = try decode(FriendSuggestion.self, """
        {"id":"u1","username":"alice","displayName":"Alice","avatarUrl":null,"reasons":[{"kind":"in-your-contacts"}],
         "languages":"fr","countryCode":33,"bannerUrl":"","accentColor":{"hex":"#fff"},
         "profileDecor":{"avatarRing":"aurora","banner":{"pack":"core","item":"b-1","origin":"builtin","contract":null}}}
        """)

        XCTAssertEqual(decoded.id, "u1")
        XCTAssertEqual(decoded.reasons, [.inYourContacts])
        XCTAssertTrue(decoded.languages.isEmpty)
        XCTAssertNil(decoded.countryCode)
        XCTAssertNil(decoded.bannerUrl)
        XCTAssertNil(decoded.accentColor)
        XCTAssertNil(decoded.profileDecor.avatarRing)
        XCTAssertEqual(decoded.profileDecor.banner, ServedProfileDecorItem(pack: "core", item: "b-1", origin: .builtin))
    }

    // MARK: - Aller-retour du cache

    func test_suggestion_encodedForTheCache_decodesToTheSameValue() throws {
        let original = FriendSuggestion(
            id: "u1", username: "alice", displayName: "Alice", avatarUrl: "https://img.test/a.png",
            reasons: [
                .inYourContacts, .mutualFriends(count: 3), .inAFriendsContacts(count: 2), .closeCircleChain,
                .sharedCommunity(count: 1, communityName: nil), .sharedLanguage(languages: ["fr"])
            ],
            languages: ["fr", "en"], countryCode: "BR", bannerUrl: "https://img.test/b.png", accentColor: "2A9D8F",
            profileDecor: ServedProfileDecor(avatarRing: ServedProfileDecorItem(pack: "aurora", item: "ring-1", origin: .official, contract: "abc.json"))
        )

        let roundTripped = try JSONDecoder().decode(FriendSuggestion.self, from: JSONEncoder().encode(original))

        XCTAssertEqual(roundTripped, original)
    }

    func test_name_emptyDisplayName_fallsBackToTheUsername() {
        XCTAssertEqual(FriendSuggestion(id: "u1", username: "alice", displayName: "").name, "alice")
        XCTAssertEqual(FriendSuggestion(id: "u1", username: "alice", displayName: "Alice").name, "Alice")
    }
}
