import XCTest
@testable import MeeshySDK

final class PreferenceServiceTests: XCTestCase {
    private var mock: MockAPIClient!
    private var service: PreferenceService!

    override func setUp() {
        super.setUp()
        mock = MockAPIClient()
        service = PreferenceService(api: mock)
    }

    override func tearDown() {
        mock.reset()
        super.tearDown()
    }

    // MARK: - Helpers

    private func makeCategory(id: String = "cat1", name: String = "Work") -> ConversationCategory {
        ConversationCategory(
            id: id, name: name, color: "#FF0000",
            icon: "briefcase", order: 0, isExpanded: true
        )
    }

    private func makeConversationPreferences() -> APIConversationPreferences {
        APIConversationPreferences(
            isPinned: true, isMuted: false, isArchived: false,
            deletedForUserAt: nil, tags: ["important"],
            categoryId: "cat1", reaction: nil,
            customName: nil, mentionsOnly: nil
        )
    }

    private func makeUserPreferences() -> UserPreferences {
        UserPreferences(
            privacy: .defaults,
            audio: .defaults,
            message: .defaults,
            notification: .defaults,
            video: .defaults,
            document: .defaults,
            application: .defaults
        )
    }

    // MARK: - getCategories

    func testGetCategoriesReturnsCategories() async throws {
        let categories = [makeCategory(), makeCategory(id: "cat2", name: "Personal")]
        let response = APIResponse(success: true, data: categories, error: nil)
        mock.stub("/me/preferences/categories", result: response)

        let result = try await service.getCategories()

        XCTAssertEqual(result.count, 2)
        XCTAssertEqual(result[0].id, "cat1")
        XCTAssertEqual(result[0].name, "Work")
        XCTAssertEqual(result[0].color, "#FF0000")
        XCTAssertEqual(result[0].icon, "briefcase")
        XCTAssertEqual(result[1].id, "cat2")
        XCTAssertEqual(result[1].name, "Personal")
        XCTAssertEqual(mock.requestCount, 1)
        XCTAssertEqual(mock.lastRequest?.endpoint, "/me/preferences/categories")
        XCTAssertEqual(mock.lastRequest?.method, "GET")
    }

    func testGetCategoriesReturnsEmptyList() async throws {
        let response = APIResponse<[ConversationCategory]>(success: true, data: [], error: nil)
        mock.stub("/me/preferences/categories", result: response)

        let result = try await service.getCategories()

        XCTAssertTrue(result.isEmpty)
    }

    // MARK: - getConversationPreferences

    func testGetConversationPreferencesReturnsPreferences() async throws {
        let prefs = makeConversationPreferences()
        let response = APIResponse(success: true, data: prefs, error: nil)
        mock.stub("/user-preferences/conversations/conv123", result: response)

        let result = try await service.getConversationPreferences(conversationId: "conv123")

        XCTAssertEqual(result.isPinned, true)
        XCTAssertEqual(result.isMuted, false)
        XCTAssertEqual(result.isArchived, false)
        XCTAssertEqual(result.tags, ["important"])
        XCTAssertEqual(result.categoryId, "cat1")
        XCTAssertNil(result.reaction)
        XCTAssertEqual(mock.requestCount, 1)
        XCTAssertEqual(mock.lastRequest?.endpoint, "/user-preferences/conversations/conv123")
        XCTAssertEqual(mock.lastRequest?.method, "GET")
    }

    func testGetConversationPreferencesThrowsOnError() async {
        mock.errorToThrow = MeeshyError.server(statusCode: 404, message: "Not found")

        do {
            _ = try await service.getConversationPreferences(conversationId: "missing")
            XCTFail("Expected error to be thrown")
        } catch let error as MeeshyError {
            if case .server(let code, _) = error {
                XCTAssertEqual(code, 404)
            } else {
                XCTFail("Expected MeeshyError.server, got \(error)")
            }
        } catch {
            XCTFail("Expected MeeshyError, got \(error)")
        }
    }

    // MARK: - updateConversationPreferences

    func testUpdateConversationPreferencesCallsCorrectEndpoint() async throws {
        let response = APIResponse(success: true, data: EmptySuccess(), error: nil)
        mock.stub("/user-preferences/conversations/conv123", result: response)

        let request = UpdateConversationPreferencesRequest(isPinned: true, isMuted: false)
        try await service.updateConversationPreferences(conversationId: "conv123", request: request)

        XCTAssertEqual(mock.requestCount, 1)
        XCTAssertEqual(mock.lastRequest?.endpoint, "/user-preferences/conversations/conv123")
        XCTAssertEqual(mock.lastRequest?.method, "PUT")
    }

    /// #10716 — la passerelle répond la ligne ENTIÈRE ; le décodage de l'accusé ne doit pas
    /// exiger un dictionnaire de chaînes (« Type mismatch for type String at path data.isPinned »).
    func testUpdateConversationPreferencesAcknowledgementDecodesTheFullRowResponse() throws {
        let json = Data("""
        {"success":true,"data":{"id":"p1","isPinned":true,"isMuted":false,"tags":["a"],"categoryId":null,"version":3}}
        """.utf8)
        let ack = try JSONDecoder().decode(APIResponse<EmptySuccess>.self, from: json)
        XCTAssertTrue(ack.success)
        XCTAssertThrowsError(try JSONDecoder().decode(APIResponse<[String: String]>.self, from: json),
                             "l'ancien type attendu échouait sur cette réponse")
    }

    func testUpdateConversationPreferencesThrowsOnError() async {
        mock.errorToThrow = MeeshyError.server(statusCode: 400, message: "Invalid request")

        let request = UpdateConversationPreferencesRequest(isPinned: true)

        do {
            try await service.updateConversationPreferences(conversationId: "conv1", request: request)
            XCTFail("Expected error to be thrown")
        } catch let error as MeeshyError {
            if case .server(let code, _) = error {
                XCTAssertEqual(code, 400)
            } else {
                XCTFail("Expected MeeshyError.server, got \(error)")
            }
        } catch {
            XCTFail("Expected MeeshyError, got \(error)")
        }
    }

    // MARK: - patchCategory

    func testPatchCategoryCallsCorrectEndpoint() async throws {
        let response = APIResponse(success: true, data: EmptySuccess(), error: nil)
        mock.stub("/me/preferences/categories/cat1", result: response)

        try await service.patchCategory(id: "cat1", isExpanded: false)

        XCTAssertEqual(mock.requestCount, 1)
        XCTAssertEqual(mock.lastRequest?.endpoint, "/me/preferences/categories/cat1")
        XCTAssertEqual(mock.lastRequest?.method, "PATCH")
    }

    func testPatchCategoryWithExpandedTrue() async throws {
        let response = APIResponse(success: true, data: EmptySuccess(), error: nil)
        mock.stub("/me/preferences/categories/cat2", result: response)

        try await service.patchCategory(id: "cat2", isExpanded: true)

        XCTAssertEqual(mock.lastRequest?.endpoint, "/me/preferences/categories/cat2")
        XCTAssertEqual(mock.lastRequest?.method, "PATCH")
    }

    /// #10716 — un PATCH de catégorie rend la LIGNE (`isExpanded` booléen, `order` entier) et un PATCH
    /// de préférences rend la catégorie (booléens) : aucun n'est un dictionnaire de chaînes.
    func testPatchAcknowledgementsDecodeTheRowsTheGatewayServes() throws {
        let category = Data(#"{"success":true,"data":{"id":"c1","name":"Travail","isExpanded":false,"order":2}}"#.utf8)
        let privacy = Data(#"{"success":true,"data":{"showOnlineStatus":true,"showLastSeen":false}}"#.utf8)
        XCTAssertTrue(try JSONDecoder().decode(APIResponse<EmptySuccess>.self, from: category).success)
        XCTAssertTrue(try JSONDecoder().decode(APIResponse<EmptySuccess>.self, from: privacy).success)
        XCTAssertThrowsError(try JSONDecoder().decode(APIResponse<[String: String]>.self, from: category))
    }

    // MARK: - getAllPreferences

    func testGetAllPreferencesReturnsDefaults() async throws {
        let prefs = makeUserPreferences()
        let response = APIResponse(success: true, data: prefs, error: nil)
        mock.stub("/me/preferences", result: response)

        let result = try await service.getAllPreferences()

        XCTAssertEqual(result.privacy.showOnlineStatus, true)
        XCTAssertEqual(result.audio.audioQuality, .high)
        XCTAssertEqual(result.message.sendOnEnter, true)
        XCTAssertEqual(result.notification.pushEnabled, true)
        XCTAssertEqual(result.video.videoQuality, .auto)
        XCTAssertEqual(result.document.autoDownloadEnabled, false)
        XCTAssertEqual(result.application.theme, .auto)
        XCTAssertEqual(mock.requestCount, 1)
        XCTAssertEqual(mock.lastRequest?.endpoint, "/me/preferences")
        XCTAssertEqual(mock.lastRequest?.method, "GET")
    }

    /// #26646 — l'annonce d'une catégorie ne relit qu'elle.
    func test_getPreferences_namesTheCategoriesItWants_inOneRead() async throws {
        mock.stub("/me/preferences", result: APIResponse(success: true, data: makeUserPreferences(), error: nil))

        _ = try await service.getPreferences([.video, .audio])

        XCTAssertEqual(mock.requestCount, 1)
        XCTAssertEqual(mock.lastRequest?.endpoint, "/me/preferences")
        XCTAssertEqual(mock.lastRequest?.queryItems, [URLQueryItem(name: "categories", value: "audio,video")])
    }

    func test_getPreferences_ofEveryCategory_readsAsBefore() async throws {
        mock.stub("/me/preferences", result: APIResponse(success: true, data: makeUserPreferences(), error: nil))

        _ = try await service.getPreferences(Set(PreferenceCategory.allCases))

        XCTAssertEqual(mock.requestCount, 1)
        XCTAssertNil(mock.lastRequest?.queryItems)
    }

    /// Le fil du contrat C20 : chaque bloc est le `data` de sa route, un bloc absent reste absent.
    func test_getPreferencesSnapshot_readsTheJoinedBlocks_andLeavesTheMissingOnesOut() async throws {
        mock.stubWire("/me/preferences", json: #"""
        {"success":true,"data":{
        "included":{"translation-display":{"defaultRules":[{"source":"en","target":"fr","kind":"*","engine":"*"}]},
        "consents":{"consents":[]},"conversations":[]}}}
        """#)

        let snapshot = try await service.getPreferencesSnapshot()

        XCTAssertEqual(mock.lastRequest?.queryItems,
                       [URLQueryItem(name: "include", value: "categories,conversations,consents,translation-display")])
        XCTAssertEqual(snapshot.translationRules, [.init(source: "en", target: "fr")])
        XCTAssertEqual(snapshot.consents, [])
        XCTAssertEqual(snapshot.conversationPreferences(changedSince: nil)?.count, 0)
        XCTAssertNil(snapshot.everyCategory)
    }

    func test_getPreferencesSnapshot_fromAnOlderGateway_carriesNoBlock() async throws {
        mock.stub("/me/preferences", result: APIResponse(
            success: true, data: PreferencesSnapshot(preferences: makeUserPreferences()), error: nil))

        let snapshot = try await service.getPreferencesSnapshot()

        XCTAssertTrue(snapshot.carriesNoBlock)
    }

    /// Une liste jointe est une première page : pleine, elle ne prouve pas qu'elle est entière.
    func test_snapshot_aFullPage_leavesTheRestToTheUnitRoute() {
        let old = Date(timeIntervalSince1970: 1_000)
        let rows = (0..<100).map { _ in APIConversationPreferences(isPinned: true, version: 1, updatedAt: old) }
        let snapshot = PreferencesSnapshot(preferences: makeUserPreferences(), categories: nil, conversations: rows)

        XCTAssertNil(snapshot.conversationPreferences(changedSince: nil))
        XCTAssertEqual(snapshot.conversationPreferences(changedSince: old.addingTimeInterval(1))?.count, 0)
    }

    func testGetAllPreferencesWithCustomValues() async throws {
        var prefs = makeUserPreferences()
        prefs.privacy.showOnlineStatus = false
        prefs.audio.audioQuality = .lossless
        prefs.application.theme = .dark
        let response = APIResponse(success: true, data: prefs, error: nil)
        mock.stub("/me/preferences", result: response)

        let result = try await service.getAllPreferences()

        XCTAssertEqual(result.privacy.showOnlineStatus, false)
        XCTAssertEqual(result.audio.audioQuality, .lossless)
        XCTAssertEqual(result.application.theme, .dark)
    }

    func testGetAllPreferencesThrowsOnError() async {
        mock.errorToThrow = MeeshyError.auth(.sessionExpired)

        do {
            _ = try await service.getAllPreferences()
            XCTFail("Expected error to be thrown")
        } catch let error as MeeshyError {
            if case .auth(.sessionExpired) = error {
                // expected
            } else {
                XCTFail("Expected MeeshyError.auth(.sessionExpired), got \(error)")
            }
        } catch {
            XCTFail("Expected MeeshyError, got \(error)")
        }
    }

    // MARK: - patchPreferences

    func testPatchPreferencesPrivacy() async throws {
        let response = APIResponse(success: true, data: EmptySuccess(), error: nil)
        mock.stub("/me/preferences/privacy", result: response)

        let body = ["showOnlineStatus": false]
        try await service.patchPreferences(category: .privacy, body: body)

        XCTAssertEqual(mock.requestCount, 1)
        XCTAssertEqual(mock.lastRequest?.endpoint, "/me/preferences/privacy")
        XCTAssertEqual(mock.lastRequest?.method, "PATCH")
    }

    func testPatchPreferencesAudio() async throws {
        let response = APIResponse(success: true, data: EmptySuccess(), error: nil)
        mock.stub("/me/preferences/audio", result: response)

        let body = ["transcriptionEnabled": true]
        try await service.patchPreferences(category: .audio, body: body)

        XCTAssertEqual(mock.lastRequest?.endpoint, "/me/preferences/audio")
        XCTAssertEqual(mock.lastRequest?.method, "PATCH")
    }

    func testPatchPreferencesMessage() async throws {
        let response = APIResponse(success: true, data: EmptySuccess(), error: nil)
        mock.stub("/me/preferences/message", result: response)

        let body = ["sendOnEnter": false]
        try await service.patchPreferences(category: .message, body: body)

        XCTAssertEqual(mock.lastRequest?.endpoint, "/me/preferences/message")
    }

    func testPatchPreferencesNotification() async throws {
        let response = APIResponse(success: true, data: EmptySuccess(), error: nil)
        mock.stub("/me/preferences/notification", result: response)

        let body = ["pushEnabled": false]
        try await service.patchPreferences(category: .notification, body: body)

        XCTAssertEqual(mock.lastRequest?.endpoint, "/me/preferences/notification")
    }

    func testPatchPreferencesVideo() async throws {
        let response = APIResponse(success: true, data: EmptySuccess(), error: nil)
        mock.stub("/me/preferences/video", result: response)

        let body = ["mirrorLocalVideo": false]
        try await service.patchPreferences(category: .video, body: body)

        XCTAssertEqual(mock.lastRequest?.endpoint, "/me/preferences/video")
    }

    func testPatchPreferencesDocument() async throws {
        let response = APIResponse(success: true, data: EmptySuccess(), error: nil)
        mock.stub("/me/preferences/document", result: response)

        let body = ["autoDownloadEnabled": true]
        try await service.patchPreferences(category: .document, body: body)

        XCTAssertEqual(mock.lastRequest?.endpoint, "/me/preferences/document")
    }

    func testPatchPreferencesApplication() async throws {
        let response = APIResponse(success: true, data: EmptySuccess(), error: nil)
        mock.stub("/me/preferences/application", result: response)

        let body = ["compactMode": true]
        try await service.patchPreferences(category: .application, body: body)

        XCTAssertEqual(mock.lastRequest?.endpoint, "/me/preferences/application")
    }

    func testPatchPreferencesThrowsOnError() async {
        mock.errorToThrow = MeeshyError.server(statusCode: 400, message: "Invalid body")

        do {
            let body = ["invalid": true]
            try await service.patchPreferences(category: .privacy, body: body)
            XCTFail("Expected error to be thrown")
        } catch let error as MeeshyError {
            if case .server(let code, _) = error {
                XCTAssertEqual(code, 400)
            } else {
                XCTFail("Expected MeeshyError.server, got \(error)")
            }
        } catch {
            XCTFail("Expected MeeshyError, got \(error)")
        }
    }

    // MARK: - resetPreferences

    func testResetPreferencesPrivacy() async throws {
        let response = APIResponse(success: true, data: ["reset": true], error: nil)
        mock.stub("/me/preferences/privacy", result: response)

        try await service.resetPreferences(category: .privacy)

        XCTAssertEqual(mock.requestCount, 1)
        XCTAssertEqual(mock.lastRequest?.endpoint, "/me/preferences/privacy")
        XCTAssertEqual(mock.lastRequest?.method, "DELETE")
    }

    func testResetPreferencesAudio() async throws {
        let response = APIResponse(success: true, data: ["reset": true], error: nil)
        mock.stub("/me/preferences/audio", result: response)

        try await service.resetPreferences(category: .audio)

        XCTAssertEqual(mock.lastRequest?.endpoint, "/me/preferences/audio")
        XCTAssertEqual(mock.lastRequest?.method, "DELETE")
    }

    func testResetPreferencesAllCategories() async throws {
        for category in PreferenceCategory.allCases {
            mock.reset()
            let response = APIResponse(success: true, data: ["reset": true], error: nil)
            mock.stub("/me/preferences/\(category.rawValue)", result: response)

            try await service.resetPreferences(category: category)

            XCTAssertEqual(mock.lastRequest?.endpoint, "/me/preferences/\(category.rawValue)")
            XCTAssertEqual(mock.lastRequest?.method, "DELETE")
        }
    }

    func testResetPreferencesThrowsOnError() async {
        mock.errorToThrow = MeeshyError.server(statusCode: 500, message: "Internal error")

        do {
            try await service.resetPreferences(category: .privacy)
            XCTFail("Expected error to be thrown")
        } catch let error as MeeshyError {
            if case .server(let code, let msg) = error {
                XCTAssertEqual(code, 500)
                XCTAssertEqual(msg, "Internal error")
            } else {
                XCTFail("Expected MeeshyError.server, got \(error)")
            }
        } catch {
            XCTFail("Expected MeeshyError, got \(error)")
        }
    }

    // MARK: - Network error propagation

    func testGetCategoriesThrowsOnNetworkError() async {
        mock.errorToThrow = MeeshyError.network(.noConnection)

        do {
            _ = try await service.getCategories()
            XCTFail("Expected error to be thrown")
        } catch let error as MeeshyError {
            if case .network(.noConnection) = error {
                // expected
            } else {
                XCTFail("Expected MeeshyError.network(.noConnection), got \(error)")
            }
        } catch {
            XCTFail("Expected MeeshyError, got \(error)")
        }

        XCTAssertEqual(mock.requestCount, 1)
    }

    // MARK: - createCategory

    func testCreateCategoryPostsCorrectEndpointAndDecodesResponse() async throws {
        let returned = makeCategory(id: "newCat", name: "Family")
        let response = APIResponse(success: true, data: returned, error: nil)
        mock.stub("/me/preferences/categories", result: response)

        let result = try await service.createCategory(name: "Family", color: nil, icon: nil)

        XCTAssertEqual(result.id, "newCat")
        XCTAssertEqual(result.name, "Family")
        XCTAssertEqual(mock.requestCount, 1)
        XCTAssertEqual(mock.lastRequest?.endpoint, "/me/preferences/categories")
        XCTAssertEqual(mock.lastRequest?.method, "POST")
    }

    func testCreateCategoryThrowsOnError() async {
        mock.errorToThrow = MeeshyError.server(statusCode: 400, message: "invalid name")

        do {
            _ = try await service.createCategory(name: "", color: nil, icon: nil)
            XCTFail("Expected error to be thrown")
        } catch {
            // expected
        }
    }

    // MARK: - getMyConversationTags
    //
    // The SDK aggregates tags client-side from /user-preferences/conversations
    // (the same endpoint the webapp uses), there is no dedicated server route.

    func testGetMyConversationTagsReturnsDistinctSortedTags() async throws {
        let prefs1 = APIConversationPreferences(tags: ["urgent", "family"])
        let prefs2 = APIConversationPreferences(tags: ["family", "Work"])
        let prefs3 = APIConversationPreferences(tags: nil)
        let response = APIResponse(success: true, data: [prefs1, prefs2, prefs3], error: nil)
        mock.stub("/user-preferences/conversations", result: response)

        let result = try await service.getMyConversationTags()

        XCTAssertEqual(result, ["family", "urgent", "Work"])
        XCTAssertEqual(mock.lastRequest?.endpoint, "/user-preferences/conversations")
        XCTAssertEqual(mock.lastRequest?.method, "GET")
    }

    func testGetMyConversationTagsReturnsEmptyWhenNoPrefs() async throws {
        let response = APIResponse(success: true, data: [APIConversationPreferences](), error: nil)
        mock.stub("/user-preferences/conversations", result: response)

        let result = try await service.getMyConversationTags()

        XCTAssertEqual(result, [])
    }

    func testGetMyConversationTagsTrimsAndIgnoresBlanks() async throws {
        let prefs = APIConversationPreferences(tags: ["  urgent  ", "", "  ", "family"])
        let response = APIResponse(success: true, data: [prefs], error: nil)
        mock.stub("/user-preferences/conversations", result: response)

        let result = try await service.getMyConversationTags()

        XCTAssertEqual(result, ["family", "urgent"])
    }

    // MARK: - conversationPreferences(changedSince:) — le rattrapage (#18916)

    private static let newestServedAt = Date(timeIntervalSince1970: 1_795_000_000)

    /// Une page SERVIE par `GET /user-preferences/conversations` : `count`
    /// lignes datées une minute plus tôt l'une que l'autre, la première à
    /// `newestServedAt` moins `startIndex` minutes — l'ordre `updatedAt desc`
    /// de la route.
    private func servedPageJSON(count: Int, startIndex: Int = 0, hasMore: Bool) -> String {
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        let rows = (startIndex..<(startIndex + count)).map { index in
            let updatedAt = formatter.string(from: Self.newestServedAt.addingTimeInterval(Double(-60 * index)))
            return #"{"conversationId":"c\#(index)","isPinned":true,"isMuted":false,"mentionsOnly":false,"isArchived":false,"tags":[],"categoryId":null,"orderInCategory":null,"customName":null,"reaction":null,"version":2,"updatedAt":"\#(updatedAt)"}"#
        }.joined(separator: ",")
        return #"{"success":true,"data":[\#(rows)],"pagination":{"total":150,"offset":\#(startIndex),"limit":100,"hasMore":\#(hasMore)}}"#
    }

    private func offsets() -> [String?] {
        mock.requests.map { request in request.queryItems?.first(where: { $0.name == "offset" })?.value }
    }

    func test_conversationPreferences_withoutWatermark_readsEveryPageUntilTheLastOne() async throws {
        mock.stubWireSequence("/user-preferences/conversations", jsons: [
            servedPageJSON(count: 100, hasMore: true),
            servedPageJSON(count: 50, startIndex: 100, hasMore: false)
        ])

        let served = try await service.conversationPreferences(changedSince: nil)

        XCTAssertEqual(served.count, 150, "sans filigrane, toutes les lignes servies se relisent")
        XCTAssertEqual(served.last?.conversationId, "c149")
        XCTAssertEqual(offsets(), ["0", "100"], "chaque page reprend là où la précédente s'est arrêtée")
        XCTAssertEqual(mock.requests.first?.queryItems?.first(where: { $0.name == "limit" })?.value, "100")
    }

    func test_conversationPreferences_sinceWatermark_stopsAtTheFirstOlderRow() async throws {
        mock.stubWireSequence("/user-preferences/conversations", jsons: [
            servedPageJSON(count: 100, hasMore: true),
            servedPageJSON(count: 50, startIndex: 100, hasMore: false)
        ])
        let watermark = Self.newestServedAt.addingTimeInterval(-60 * 59.5)

        let served = try await service.conversationPreferences(changedSince: watermark)

        XCTAssertEqual(served.map { $0.conversationId ?? "" }, (0..<60).map { "c\($0)" },
                       "la route trie `updatedAt desc` : tout ce qui suit la première ligne plus ancienne l'est aussi")
        XCTAssertEqual(mock.requestCount, 1, "le filigrane atteint, la page suivante n'est jamais demandée")
    }
}
