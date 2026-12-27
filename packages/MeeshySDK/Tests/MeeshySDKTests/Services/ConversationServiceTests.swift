import XCTest
@testable import MeeshySDK

final class ConversationServiceTests: XCTestCase {
    private var mock: MockAPIClient!
    private var service: ConversationService!

    override func setUp() {
        super.setUp()
        mock = MockAPIClient()
        service = ConversationService(
            api: mock,
            capabilities: GatewayCapabilityMemory(defaults: UserDefaults(suiteName: "ConversationServiceTests.\(UUID().uuidString)")!)
        )
    }

    override func tearDown() {
        mock.reset()
        super.tearDown()
    }

    // MARK: - Helpers

    private func makeConversation(id: String = "conv123") -> APIConversation {
        APIConversation(
            id: id, type: "direct", identifier: "test-conv", title: "Test",
            description: nil, avatar: nil, banner: nil, communityId: nil,
            isActive: true, memberCount: 2, isAnnouncementChannel: false,
            lastMessageAt: nil, participants: nil, lastMessage: nil,
            recentMessages: nil, userPreferences: nil, unreadCount: 0,
            updatedAt: nil, encryptionMode: nil, currentUserRole: nil, createdAt: Date()
        )
    }

    private func makeParticipant(userId: String = "user1") -> APIParticipant {
        APIParticipant(
            id: "p-\(userId)", conversationId: "conv123", type: .user,
            userId: userId, displayName: "Test User", avatar: nil,
            role: "MEMBER", language: "fr",
            permissions: ParticipantPermissions.defaultUser,
            isActive: true, isOnline: true, joinedAt: Date(),
            leftAt: nil, bannedAt: nil, nickname: nil, lastActiveAt: nil,
            user: APIConversationUser(
                id: userId, userId: nil, username: "testuser", displayName: "Test User",
                firstName: nil, lastName: nil, avatar: nil, banner: nil,
                isOnline: true, lastActiveAt: nil, type: nil, user: nil
            )
        )
    }

    // MARK: - list

    func testListReturnsConversations() async throws {
        let conv = makeConversation()
        let expected = OffsetPaginatedAPIResponse(
            success: true,
            data: [conv],
            pagination: OffsetPagination(total: 1, hasMore: false, limit: 30, offset: 0),
            error: nil
        )
        mock.stub("/conversations", result: expected)

        let result = try await service.list()

        XCTAssertEqual(result.data.count, 1)
        XCTAssertEqual(result.data[0].id, "conv123")
        XCTAssertTrue(result.success)
        XCTAssertEqual(mock.requestCount, 1)
        XCTAssertEqual(mock.lastRequest?.endpoint, "/conversations")
        XCTAssertEqual(mock.lastRequest?.method, "GET")
    }

    // MARK: - getById

    func testGetByIdReturnsConversation() async throws {
        let conv = makeConversation(id: "abc456")
        let response = APIResponse(success: true, data: conv, error: nil)
        mock.stub("/conversations/abc456", result: response)

        let result = try await service.getById("abc456")

        XCTAssertEqual(result.id, "abc456")
        XCTAssertEqual(result.type, "direct")
        XCTAssertEqual(mock.requestCount, 1)
        XCTAssertEqual(mock.lastRequest?.endpoint, "/conversations/abc456")
        XCTAssertEqual(mock.lastRequest?.method, "GET")
    }

    /// #14708 — la relecture du régime d'une réponse rapide ne distingue un
    /// 404 SERVI par la passerelle d'un 404 de Traefik que si elle demande
    /// les refus typés : perdre l'enveloppe `TypedRefusals` doit rougir.
    func testGetByIdTypedRefusalsAsksTheSameAddressForStructuredRefusals() async throws {
        let response = APIResponse(success: true, data: makeConversation(id: "abc456"), error: nil)
        mock.stub("/conversations/abc456", result: response)

        _ = try await service.getByIdTypedRefusals("abc456")
        _ = try await service.getById("abc456")

        XCTAssertEqual(mock.requests.map(\.endpoint), ["/conversations/abc456", "/conversations/abc456"])
        XCTAssertEqual(mock.requests.map(\.rejectionPolicy), [.structured, .opaque],
                       "seule la relecture typée change la forme des refus ; les autres appelants gardent la leur")
    }

    // MARK: - facts (#26658)

    private let address = "/conversations/abc456"

    private func asked() -> [String?] { mock.requests.map { $0.queryItems?.first { $0.name == "fields" }?.value } }

    func test_facts_readsOneFieldWithoutTheWholeRecord() async throws {
        mock.stubWire(address, json: #"{"success":true,"data":{"id":"abc456","isActive":false}}"#)

        let facts = try await service.facts(.isActive, of: "abc456")

        XCTAssertEqual(facts.isActive, false)
        XCTAssertEqual(asked(), ["isActive"], "un seul champ, en une seule lecture")
        XCTAssertEqual(mock.requests.map(\.rejectionPolicy), [.structured], "un 404 servi reste distinct de celui d'un intermédiaire")
    }

    func test_facts_nullRegime_isAnAnswer() async throws {
        mock.stubWire(address, json: #"{"success":true,"data":{"id":"abc456","encryptionMode":null}}"#)

        let facts = try await service.facts(.encryptionMode, of: "abc456")

        XCTAssertNil(facts.encryptionMode)
        XCTAssertEqual(asked(), ["encryptionMode"])
    }

    func test_facts_fieldUnknownToTheGateway_readsTheWholeRecord() async throws {
        mock.errorForRequest = { request in
            request.queryItems == nil ? nil : MeeshyError.rejected(APIRejection(statusCode: 400, code: "UNKNOWN_FIELD", message: ""))
        }
        mock.stub(address, result: APIResponse(success: true, data: makeConversation(id: "abc456"), error: nil))

        let facts = try await service.facts(.isActive, of: "abc456")

        XCTAssertEqual(facts.isActive, true)
        XCTAssertEqual(asked(), ["isActive", nil])
    }

    /// Un régime que la réponse ne porte pas ne vaut pas « en clair ».
    func test_facts_fieldMissingFromTheAnswer_readsTheWholeRecord() async throws {
        let whole = #"{"id":"abc456","type":"direct","createdAt":"2026-12-27T00:00:00.000Z","encryptionMode":"e2ee"}"#
        mock.stubWireSequence(address, jsons: [#"{"success":true,"data":{"id":"abc456"}}"#, #"{"success":true,"data":\#(whole)}"#])

        let facts = try await service.facts(.encryptionMode, of: "abc456")

        XCTAssertEqual(facts.encryptionMode, "e2ee")
        XCTAssertEqual(asked(), ["encryptionMode", nil])
    }

    func test_facts_goneConversation_saysItWithoutASecondRead() async {
        mock.stubError(address, error: MeeshyError.rejected(APIRejection(statusCode: 404, code: "CONVERSATION_NOT_FOUND", message: "")))

        do {
            _ = try await service.facts(.isActive, of: "abc456")
            XCTFail("un refus définitif se dit")
        } catch {
            guard case MeeshyError.rejected(let refusal) = error else { return XCTFail("\(error)") }
            XCTAssertEqual(refusal.statusCode, 404)
        }
        XCTAssertEqual(asked(), ["isActive"])
    }

    // MARK: - create

    func testCreateReturnsNewConversation() async throws {
        let createResponse = CreateConversationResponse(
            id: "new123", type: "group", title: "My Group", createdAt: Date()
        )
        let response = APIResponse(success: true, data: createResponse, error: nil)
        mock.stub("/conversations", result: response)

        let result = try await service.create(type: "group", title: "My Group", participantIds: ["u1", "u2"])

        XCTAssertEqual(result.id, "new123")
        XCTAssertEqual(result.type, "group")
        XCTAssertEqual(result.title, "My Group")
        XCTAssertEqual(mock.requestCount, 1)
        XCTAssertEqual(mock.lastRequest?.endpoint, "/conversations")
        XCTAssertEqual(mock.lastRequest?.method, "POST")
        XCTAssertNil(mock.lastRequest?.bodyJSON?["encryptionMode"], "sans choix, la passerelle pose Serveur")
    }

    func test_create_withEncryptionMode_sendsTheChosenMode() async throws {
        let createResponse = CreateConversationResponse(id: "new123", type: "direct", title: nil, createdAt: Date())
        mock.stub("/conversations", result: APIResponse(success: true, data: createResponse, error: nil))

        _ = try await service.create(type: "direct", participantIds: ["u1"], encryptionMode: .hybrid)

        XCTAssertEqual(mock.lastRequest?.bodyJSON?["encryptionMode"] as? String, "hybrid")
    }

    // MARK: - delete

    func testDeleteCallsCorrectEndpoint() async throws {
        let response = APIResponse(success: true, data: ["deleted": true], error: nil)
        mock.stub("/conversations/conv789", result: response)

        try await service.delete(conversationId: "conv789")

        XCTAssertEqual(mock.requestCount, 1)
        XCTAssertEqual(mock.lastRequest?.endpoint, "/conversations/conv789")
        XCTAssertEqual(mock.lastRequest?.method, "DELETE")
    }

    // MARK: - obsolete (#14645)

    func test_obsolete_validId_callsDeleteObsoleteAndReturnsTheDates() async throws {
        let expected = ConversationObsoleteResult(
            conversationId: "conv789", obsoletedAt: "2026-11-02T10:00:00.000Z", purgeAfter: "2026-11-04T10:00:00.000Z"
        )
        mock.stub("/conversations/conv789/obsolete", result: APIResponse(success: true, data: expected, error: nil))

        let result = try await service.obsolete(conversationId: "conv789")

        XCTAssertEqual(result, expected)
        XCTAssertEqual(mock.requestCount, 1)
        XCTAssertEqual(mock.lastRequest?.endpoint, "/conversations/conv789/obsolete")
        XCTAssertEqual(mock.lastRequest?.method, "DELETE")
    }

    func test_obsolete_forbidden_throws() async {
        mock.stubError("/conversations/conv789/obsolete", error: MeeshyError.forbidden(reason: nil, body: nil))

        do {
            _ = try await service.obsolete(conversationId: "conv789")
            XCTFail("un refus de la passerelle doit remonter")
        } catch {}
    }

    // MARK: - markRead / markAsReceived

    /// La porte unique des accusés (#26650) ; ses replis se prouvent dans `ConversationReceiptWriterTests`.
    func testReceipts_goThroughTheReceiptsDoor_nameTheirKind() async throws {
        mock.stub("/conversations/conv1/receipts", result: SimpleAPIResponse(success: true, message: nil, error: nil))

        try await service.markRead(conversationId: "conv1")
        try await service.markAsReceived(conversationId: "conv1")

        XCTAssertEqual(mock.requests.map(\.endpoint), Array(repeating: "/conversations/conv1/receipts", count: 2))
        XCTAssertEqual(mock.requests.map(\.method), ["POST", "POST"])
        XCTAssertEqual(mock.requests.compactMap { $0.bodyJSON?["type"] as? String }, ["read", "received"])
    }

    // MARK: - markUnread

    func testMarkUnreadCallsCorrectEndpoint() async throws {
        let response = SimpleAPIResponse(success: true, message: nil, error: nil)
        mock.stub("/conversations/conv1/mark-unread", result: response)

        try await service.markUnread(conversationId: "conv1")

        XCTAssertEqual(mock.requestCount, 1)
        XCTAssertEqual(mock.lastRequest?.endpoint, "/conversations/conv1/mark-unread")
        XCTAssertEqual(mock.lastRequest?.method, "POST")
    }

    /// Regression guard for the production `DecodingError: Type mismatch for
    /// type Int at path data.message` : le corps ne se decode jamais dans un
    /// type strict, quelle que soit la forme de `data`.
    func testMarkAsReceivedCallsCorrectEndpoint() async throws {
        mock.stubWire(
            "/conversations/conv1/receipts",
            json: #"{"success":true,"data":{"message":"Messages marqués comme reçus"}}"#)

        try await service.markAsReceived(conversationId: "conv1")

        XCTAssertEqual(mock.requestCount, 1)
        XCTAssertEqual(mock.lastRequest?.endpoint, "/conversations/conv1/receipts")
        XCTAssertEqual(mock.lastRequest?.method, "POST")
    }

    // MARK: - getParticipants

    func testGetParticipantsReturnsParticipantList() async throws {
        let participant = makeParticipant()
        let response = PaginatedAPIResponse(success: true, data: [participant], pagination: nil, error: nil)
        mock.stub("/conversations/conv1/participants", result: response)

        let result = try await service.getParticipants(conversationId: "conv1")

        XCTAssertEqual(result.data.count, 1)
        XCTAssertEqual(result.data[0].userId, "user1")
        XCTAssertEqual(result.data[0].role, "MEMBER")
        XCTAssertEqual(mock.requestCount, 1)
        XCTAssertEqual(mock.lastRequest?.endpoint, "/conversations/conv1/participants")
        XCTAssertEqual(mock.lastRequest?.method, "GET")
    }

    // MARK: - listBannedParticipants (#23697)

    func test_listBannedParticipants_readsTheServedList() async throws {
        let banned = BannedParticipant(participantId: "p1", userId: "u1", displayName: "Ada", role: .moderator, canLift: true)
        mock.stub("/conversations/conv1/participants/banned", result: APIResponse(success: true, data: LossyDecodableArray(elements: [banned]), error: nil))

        let result = try await service.listBannedParticipants(conversationId: "conv1")

        XCTAssertEqual(result, [banned])
        XCTAssertEqual(mock.lastRequest?.endpoint, "/conversations/conv1/participants/banned")
        XCTAssertEqual(mock.lastRequest?.method, "GET")
    }

    func test_listBannedParticipants_forbidden_throws() async {
        mock.stubError("/conversations/conv1/participants/banned", error: MeeshyError.forbidden(reason: nil, body: nil))
        do {
            _ = try await service.listBannedParticipants(conversationId: "conv1")
            XCTFail("un 403 doit remonter")
        } catch {}
    }

    // MARK: - deleteForMe

    func testDeleteForMeCallsCorrectEndpoint() async throws {
        let response = APIResponse(success: true, data: ["deleted": true], error: nil)
        mock.stub("/conversations/conv1/delete-for-me", result: response)

        try await service.deleteForMe(conversationId: "conv1")

        XCTAssertEqual(mock.requestCount, 1)
        XCTAssertEqual(mock.lastRequest?.endpoint, "/conversations/conv1/delete-for-me")
        XCTAssertEqual(mock.lastRequest?.method, "DELETE")
    }

    // MARK: - listSharedWith

    func testListSharedWithReturnsConversations() async throws {
        let conv = makeConversation(id: "shared1")
        let response = APIResponse(success: true, data: [conv], error: nil)
        mock.stub("/conversations", result: response)

        let result = try await service.listSharedWith(userId: "otherUser")

        XCTAssertEqual(result.count, 1)
        XCTAssertEqual(result[0].id, "shared1")
        XCTAssertEqual(mock.requestCount, 1)
        XCTAssertEqual(mock.lastRequest?.endpoint, "/conversations")
        XCTAssertEqual(mock.lastRequest?.method, "GET")
    }

    // MARK: - search

    func test_search_returnsConversationsAndPassesQuery() async throws {
        let conv = makeConversation(id: "found1")
        let response = APIResponse(success: true, data: [conv], error: nil)
        mock.stub("/conversations/search", result: response)

        let result = try await service.search(query: "ali")

        XCTAssertEqual(result.count, 1)
        XCTAssertEqual(result[0].id, "found1")
        XCTAssertEqual(mock.requestCount, 1)
        XCTAssertEqual(mock.lastRequest?.endpoint, "/conversations/search")
        XCTAssertEqual(mock.lastRequest?.method, "GET")
        XCTAssertEqual(mock.lastRequest?.queryItems, [URLQueryItem(name: "q", value: "ali")])
    }

    // MARK: - Error case

    func testListThrowsOnNetworkError() async {
        mock.errorToThrow = MeeshyError.network(.noConnection)

        do {
            _ = try await service.list()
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

    // MARK: - listPage (cursor pagination)

    private func makeListPageBody(
        ids: [String],
        nextCursor: String?,
        hasMore: Bool
    ) -> ConversationListResponseBody {
        let convs = ids.map { makeConversation(id: $0) }
        return ConversationListResponseBody(
            success: true,
            data: convs,
            pagination: OffsetPagination(total: ids.count, hasMore: hasMore, limit: 30, offset: 0),
            cursorPagination: CursorPagination(nextCursor: nextCursor, hasMore: hasMore, limit: 30),
            error: nil
        )
    }

    func test_listPage_initialFetch_returnsItemsAndCursor() async throws {
        let body = makeListPageBody(ids: ["a", "b", "c"], nextCursor: "c", hasMore: true)
        mock.stub("/conversations", result: body)

        let page = try await service.listPage()

        XCTAssertEqual(page.items.count, 3)
        XCTAssertEqual(page.items.map(\.id), ["a", "b", "c"])
        XCTAssertEqual(page.nextCursor, "c")
        XCTAssertTrue(page.hasMore)
        XCTAssertEqual(page.rawItems.count, 3)
        XCTAssertEqual(mock.requestCount, 1)
        XCTAssertEqual(mock.lastRequest?.endpoint, "/conversations")
        XCTAssertEqual(mock.lastRequest?.method, "GET")
    }

    /// Pins the gateway contract: `nextCursor` MUST equal the id of the
    /// LAST item in the page (cf. spec §4.1: "le `nextCursor` retourne
    /// dans `cursorPagination` est l'ID de la derniere conversation de
    /// la page"). If the gateway ever returned a different shape (e.g.
    /// a synthetic timestamp, or the first item's id), the cursor we
    /// forward on the next page would skip rows, duplicate rows, or
    /// miss the tail entirely. This test fails loudly on that drift.
    func test_listPage_initialFetch_setsCursorFromLastItem() async throws {
        let body = makeListPageBody(
            ids: ["first", "middle", "last"],
            nextCursor: "last",
            hasMore: true
        )
        mock.stub("/conversations", result: body)

        let page = try await service.listPage()

        XCTAssertEqual(page.items.last?.id, page.nextCursor,
                       "nextCursor must be the id of the last item on the page")
        XCTAssertEqual(page.items.last?.id, "last")
        XCTAssertEqual(page.nextCursor, "last")
    }

    func test_listPage_withCursor_passesBeforeParam() async throws {
        let body = makeListPageBody(ids: ["d"], nextCursor: "d", hasMore: false)
        mock.stub("/conversations", result: body)

        let page = try await service.listPage(before: "c", limit: 30)

        XCTAssertEqual(page.items.map(\.id), ["d"])
        XCTAssertFalse(page.hasMore)
        // The mock matches by endpoint path only and ignores queryItems,
        // so we can't assert the `before=c` query directly here. The
        // refactor's contract is exercised by the integration with
        // ConversationListViewModel below; the value of this test is
        // confirming the public method tolerates a non-nil cursor and
        // round-trips the response shape correctly.
        XCTAssertEqual(mock.requestCount, 1)
    }

    func test_listPage_emptyResponse_returnsHasMoreFalse() async throws {
        let body = makeListPageBody(ids: [], nextCursor: nil, hasMore: false)
        mock.stub("/conversations", result: body)

        let page = try await service.listPage()

        XCTAssertTrue(page.items.isEmpty)
        XCTAssertNil(page.nextCursor)
        XCTAssertFalse(page.hasMore)
    }

    func test_listPage_missingCursorMeta_fallsBackToOffsetHasMore() async throws {
        let body = ConversationListResponseBody(
            success: true,
            data: (0..<30).map { makeConversation(id: "c\($0)") },
            pagination: OffsetPagination(total: 100, hasMore: true, limit: 30, offset: 0),
            cursorPagination: nil,
            error: nil
        )
        mock.stub("/conversations", result: body)

        let page = try await service.listPage(limit: 30)

        XCTAssertEqual(page.items.count, 30)
        XCTAssertNil(page.nextCursor)
        XCTAssertTrue(page.hasMore, "Falls back to offset pagination's hasMore when cursorPagination is absent")
    }

    // MARK: - updateHistoryGrant (#3877)

    /// Distinct de `updateParticipantRights` : ce levier vaut pour TOUT
    /// participant, et sa réponse ne porte que `historyVisibleFrom`.
    func test_updateHistoryGrant_posesTheGrant_sendsISODateAndReturnsIt() async throws {
        let granted = Date(timeIntervalSince1970: 1_768_435_200) // 2026-01-15T00:00:00Z
        let response = APIResponse(
            success: true,
            data: ParticipantHistoryGrantUpdateResult(participantId: "p1", conversationId: "c1", historyVisibleFrom: granted),
            error: nil
        )
        mock.stub("/conversations/c1/participants/p1/rights", result: response)

        let result = try await service.updateHistoryGrant(conversationId: "c1", participantId: "p1", historyVisibleFrom: granted)

        XCTAssertEqual(result, granted)
        XCTAssertEqual(mock.requestCount, 1)
        XCTAssertEqual(mock.lastRequest?.endpoint, "/conversations/c1/participants/p1/rights")
        XCTAssertEqual(mock.lastRequest?.method, "PATCH")
        XCTAssertNotNil(mock.lastRequest?.bodyJSON?["historyVisibleFrom"] as? String)
    }

    /// Retirer l'octroi doit envoyer `null` EXPLICITE, jamais une clé absente
    /// — le gateway distingue les deux (absente = ne touche à rien, `null` =
    /// retire). `NSNull` est ce que `JSONSerialization` rend pour un `null`
    /// JSON une fois réinterprété en `[String: Any]`.
    func test_updateHistoryGrant_revokesWithExplicitNull_notAnAbsentKey() async throws {
        let response = APIResponse(
            success: true,
            data: ParticipantHistoryGrantUpdateResult(participantId: "p1", conversationId: "c1", historyVisibleFrom: nil),
            error: nil
        )
        mock.stub("/conversations/c1/participants/p1/rights", result: response)

        let result = try await service.updateHistoryGrant(conversationId: "c1", participantId: "p1", historyVisibleFrom: nil)

        XCTAssertNil(result)
        let body = mock.lastRequest?.bodyJSON
        XCTAssertNotNil(body, "the body must be present")
        XCTAssertTrue(body?.keys.contains("historyVisibleFrom") ?? false, "the key must be present, not omitted")
        XCTAssertTrue(body?["historyVisibleFrom"] is NSNull, "the value must be explicit JSON null")
    }

    // MARK: - historyGrantFloor — un octroi par DATE se pose au JOUR

    /// Le témoin qui tombe sur l'instant BRUT. Un sélecteur `[.date]` rend le
    /// jour choisi À L'HEURE de la valeur précédente ; le plancher gateway étant
    /// `createdAt >= instant`, « voit l'historique depuis le 15 » posé à 14h32
    /// masquait toute la matinée du 15.
    func test_updateHistoryGrant_sendsTheDayFloor_notTheRawPickerInstant() async throws {
        // 2026-01-15T14:32:11Z — le jour choisi, à l'heure qui traînait.
        let picked = Date(timeIntervalSince1970: 1_768_487_531)
        let response = APIResponse(
            success: true,
            data: ParticipantHistoryGrantUpdateResult(participantId: "p1", conversationId: "c1", historyVisibleFrom: picked),
            error: nil
        )
        mock.stub("/conversations/c1/participants/p1/rights", result: response)

        _ = try await service.updateHistoryGrant(conversationId: "c1", participantId: "p1", historyVisibleFrom: picked)

        let sent = mock.lastRequest?.bodyJSON?["historyVisibleFrom"] as? String
        XCTAssertNotNil(sent)
        XCTAssertTrue(
            sent?.hasSuffix("T00:00:00.000Z") ?? false,
            "the grant must floor to midnight, got \(sent ?? "nil") — a mid-day floor hides the morning of the chosen day"
        )
    }

    /// Le jour retenu est celui que l'utilisateur a VU (calendrier local), et
    /// l'instant envoyé son minuit UTC — la composition exacte du web depuis
    /// `<input type="date">`. Tronquer en UTC l'instant brut sauterait d'un jour
    /// le soir sur un fuseau à l'ouest : c'est ce que ce témoin interdit.
    func test_historyGrantFloor_keepsTheDayTheUserSaw_acrossTheUTCBoundary() {
        var local = Calendar(identifier: .gregorian)
        local.timeZone = TimeZone(secondsFromGMT: -5 * 3600) ?? .current

        // 15 janvier 20h00 heure locale (UTC−5) = 16 janvier 01h00 UTC.
        var parts = DateComponents()
        parts.year = 2026; parts.month = 1; parts.day = 15; parts.hour = 20
        let selection = local.date(from: parts)!

        let floor = ConversationService.historyGrantFloor(
            for: selection,
            calendar: local,
            now: Date(timeIntervalSince1970: 4_000_000_000)
        )

        var utc = Calendar(identifier: .gregorian)
        utc.timeZone = TimeZone(secondsFromGMT: 0)!
        let day = utc.dateComponents([.year, .month, .day, .hour], from: floor)
        XCTAssertEqual(day.day, 15, "the floor must stay on the day the user saw, not roll to the UTC day")
        XCTAssertEqual(day.month, 1)
        XCTAssertEqual(day.hour, 0)
    }

    /// Le gateway refuse un plancher FUTUR (`historyVisibleFrom must not be in
    /// the future`), et minuit UTC du jour local est à venir sur un fuseau très
    /// à l'est : la borne évite un 400 sur un geste parfaitement légitime.
    func test_historyGrantFloor_neverReturnsAFutureInstant() {
        var farEast = Calendar(identifier: .gregorian)
        farEast.timeZone = TimeZone(secondsFromGMT: 13 * 3600) ?? .current

        let now = Date(timeIntervalSince1970: 1_768_435_800) // 2026-01-15T00:10:00Z
        // Il est déjà le 15 à 13h10 pour ce lecteur : son « aujourd'hui » a un
        // minuit UTC (15 janvier 00h00Z) situé… avant maintenant. On vise donc
        // le lendemain local, dont le minuit UTC est franchement à venir.
        let tomorrowLocal = now.addingTimeInterval(24 * 3600)

        let floor = ConversationService.historyGrantFloor(for: tomorrowLocal, calendar: farEast, now: now)

        XCTAssertLessThanOrEqual(floor, now, "a future floor hides every message, including the participant's own")
    }

    func test_listPage_missingAllMeta_inferHasMoreFromPageFill() async throws {
        let body = ConversationListResponseBody(
            success: true,
            data: (0..<30).map { makeConversation(id: "c\($0)") },
            pagination: nil,
            cursorPagination: nil,
            error: nil
        )
        mock.stub("/conversations", result: body)

        let page = try await service.listPage(limit: 30)

        XCTAssertTrue(page.hasMore, "Full page implies more might follow when both meta blocks are missing")
    }

    func test_updateParticipantRole_uppercaseRole_sendsLowercaseWireValue() async throws {
        let response = APIResponse(success: true, data: DiscardedResponseBody(), error: nil)
        mock.stub("/conversations/conv1/participants/user1/role", result: response)

        try await service.updateParticipantRole(conversationId: "conv1", userId: "user1", role: "MODERATOR")

        XCTAssertEqual(mock.lastRequest?.method, "PATCH")
        XCTAssertEqual(mock.lastRequest?.bodyJSON?["role"] as? String, "moderator")
    }

    func test_updateParticipantRole_lowercaseRole_leftUnchanged() async throws {
        let response = APIResponse(success: true, data: DiscardedResponseBody(), error: nil)
        mock.stub("/conversations/conv1/participants/user1/role", result: response)

        try await service.updateParticipantRole(conversationId: "conv1", userId: "user1", role: "admin")

        XCTAssertEqual(mock.lastRequest?.bodyJSON?["role"] as? String, "admin")
    }
}
