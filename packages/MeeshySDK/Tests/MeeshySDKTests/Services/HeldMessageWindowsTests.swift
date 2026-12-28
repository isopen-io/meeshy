import XCTest
@testable import MeeshySDK

/// Une fenêtre dont seuls les accusés ont bougé n'est pas retéléchargée, et ses coches restent justes (#19049, #26651).
final class HeldMessageWindowsTests: XCTestCase {

    private let path = "/conversations/c1/messages"
    private let windows = HeldMessageWindows()
    private lazy var mock: MockAPIClient = {
        let mock = MockAPIClient()
        mock.authToken = Self.token(of: "u1")
        return mock
    }()
    private lazy var service = MessageService(api: mock, windows: windows)

    private static func token(of userId: String) -> String {
        "h.\(Data(#"{"userId":"\#(userId)"}"#.utf8).base64EncodedString()).s"
    }

    private func page(readCount: Int, validator: String? = #"W/"one""#) -> MessagesAPIResponse {
        let json = """
        {"success":true,"data":[{"id":"m1","conversationId":"c1","senderId":"p1","content":"Salut",
        "createdAt":"2026-12-28T10:00:00.000Z","deliveredCount":3,"readCount":\(readCount),"recipientCount":3}]}
        """
        let decoded = try! MeeshyCoders.decoder(.api).decode(MessagesAPIResponse.self, from: Data(json.utf8))
        return decoded.reading { $0 == "ETag" ? validator : nil }
    }

    private func read(_ readCount: Int, by total: Int = 3) -> ReadStatusSummary {
        ReadStatusSummary(totalMembers: total, deliveredCount: 3, readCount: readCount, messageId: "m1")
    }

    private func list() async throws -> MessagesAPIResponse {
        try await service.list(conversationId: "c1", offset: 0, limit: 30)
    }

    private func answersUnchangedToAValidator() {
        mock.errorForRequest = { request in
            request.headers?["If-None-Match"] == nil ? nil : MeeshyError.server(statusCode: 304, message: "")
        }
    }

    private var validators: [String?] { mock.requests.map { $0.headers?["If-None-Match"] } }

    func test_list_unchangedWindow_rendersTheReceiptsHeardSince() async throws {
        windows.connected()
        mock.stub(path, result: page(readCount: 0))
        answersUnchangedToAValidator()

        _ = try await list()
        windows.heard(read(2), in: "c1")
        let reopened = try await list()

        XCTAssertEqual(validators, [nil, #"W/"one""#])
        XCTAssertEqual(reopened.data.map(\.readCount), [2])
        XCTAssertEqual(reopened.data.map(\.id), ["m1"])
    }

    /// Ce que la socket a manqué pendant la coupure ne se rattrape que par une lecture entière.
    func test_list_afterAReconnection_readsTheWholeWindowAgain() async throws {
        windows.connected()
        mock.stub(path, result: page(readCount: 0))
        answersUnchangedToAValidator()

        _ = try await list()
        windows.disconnected()
        windows.connected()
        mock.stub(path, result: page(readCount: 3))
        let reopened = try await list()

        XCTAssertEqual(validators, [nil, nil])
        XCTAssertEqual(reopened.data.map(\.readCount), [3])
    }

    func test_list_withoutASocket_readsAsBefore() async throws {
        mock.stub(path, result: page(readCount: 0))
        _ = try await list()
        _ = try await list()
        XCTAssertEqual(validators, [nil, nil])
    }

    func test_list_anotherAccount_neverPresentsTheValidatorOfTheFirst() async throws {
        windows.connected()
        mock.stub(path, result: page(readCount: 0))
        _ = try await list()
        mock.authToken = Self.token(of: "u2")
        _ = try await list()
        XCTAssertEqual(validators, [nil, nil])
    }

    /// Un accusé arrivé pendant la lecture peut manquer à la page servie : elle ne sert pas de référence.
    func test_list_aReceiptDuringTheRead_isNotHeld() async throws {
        windows.connected()
        mock.stub(path, result: page(readCount: 0))
        mock.errorForRequest = { [windows] _ in
            windows.heard(ReadStatusSummary(totalMembers: 3, deliveredCount: 3, readCount: 1, messageId: "m1"), in: "c1")
            return nil
        }
        _ = try await list()
        mock.errorForRequest = nil
        _ = try await list()
        XCTAssertEqual(validators, [nil, nil])
    }

    /// La connexion change pendant qu'un 304 revient : la page gardée n'est plus sûre, la fenêtre se relit entière.
    func test_list_unchangedAnswerAcrossAReconnection_readsInFull() async throws {
        windows.connected()
        mock.stub(path, result: page(readCount: 0))
        _ = try await list()
        mock.errorForRequest = { [windows] request in
            guard request.headers?["If-None-Match"] != nil else { return nil }
            windows.connected()
            return MeeshyError.server(statusCode: 304, message: "")
        }
        mock.stub(path, result: page(readCount: 3))

        let reopened = try await list()

        XCTAssertEqual(validators, [nil, #"W/"one""#, nil])
        XCTAssertEqual(reopened.data.map(\.readCount), [3])
    }

    /// Une passerelle antérieure rend un `ETag` fort : elle ignore la capacité.
    func test_list_olderGateway_isNeverHeld() async throws {
        windows.connected()
        mock.stub(path, result: page(readCount: 0, validator: #""strong""#))
        _ = try await list()
        _ = try await list()
        XCTAssertEqual(validators, [nil, nil])
    }

    func test_heard_anotherMessageOrAnEmptySummary_changesNothing() async throws {
        windows.connected()
        mock.stub(path, result: page(readCount: 1))
        answersUnchangedToAValidator()
        _ = try await list()

        windows.heard(read(0, by: 0), in: "c1")
        windows.heard(ReadStatusSummary(totalMembers: 3, deliveredCount: 3, readCount: 3, messageId: "m9"), in: "c1")
        windows.heard(read(3), in: "c2")

        let reopened = try await list()
        XCTAssertEqual(reopened.data.map(\.readCount), [1])
    }

    // MARK: - Un lot résumé par son seul dernier message

    /// Deux messages, du plus ancien au plus récent, écrits par les comptes donnés.
    private func thread(_ authors: [String]) -> MessagesAPIResponse {
        let rows = authors.enumerated().map { index, author in
            """
            {"id":"m\(index + 1)","conversationId":"c1","senderId":"p-\(author)","sender":{"id":"p-\(author)","userId":"\(author)"},
            "content":"Salut","createdAt":"2026-12-28T10:0\(index):00.000Z","deliveredCount":0,"readCount":0,"recipientCount":3}
            """
        }
        let json = #"{"success":true,"data":["# + rows.joined(separator: ",") + "]}"
        let decoded = try! MeeshyCoders.decoder(.api).decode(MessagesAPIResponse.self, from: Data(json.utf8))
        return decoded.reading { $0 == "ETag" ? #"W/"one""# : nil }
    }

    private func validatorsAfter(_ heard: [(id: String, reads: Int)], in authors: [String]) async throws -> [String?] {
        windows.connected()
        mock.stub(path, result: thread(authors))
        answersUnchangedToAValidator()
        _ = try await list()
        for receipt in heard {
            windows.heard(ReadStatusSummary(totalMembers: 3, deliveredCount: receipt.reads, readCount: receipt.reads,
                                            messageId: receipt.id), in: "c1")
        }
        _ = try await list()
        return validators
    }

    func test_list_onlyTheLastOfMyMessagesWasSummed_readsTheWholeWindowAgain() async throws {
        let sent = try await validatorsAfter([("m2", 2)], in: ["u1", "u1"])
        XCTAssertEqual(sent, [nil, nil])
    }

    /// Mon message est suivi de celui d'un autre : moi compris, deux personnes ont lu le sien, une seule a lu le mien.
    func test_list_theLastMessageIsSomeoneElses_onlyOtherReadersCount() async throws {
        let sent = try await validatorsAfter([("m2", 2)], in: ["u1", "u2"])
        XCTAssertEqual(sent, [nil, nil])
    }

    func test_list_myOwnReading_keepsTheWindow() async throws {
        let sent = try await validatorsAfter([("m2", 1)], in: ["u1", "u2"])
        XCTAssertEqual(sent, [nil, #"W/"one""#])
    }

    func test_list_eachMessageWasSummed_inAnyOrder_keepsTheWindow() async throws {
        let sent = try await validatorsAfter([("m2", 2), ("m1", 2)], in: ["u1", "u1"])
        XCTAssertEqual(sent, [nil, #"W/"one""#])
    }

    /// Les coches des messages des autres ne se montrent pas : elles ne coûtent pas une lecture.
    func test_list_olderMessageOfSomeoneElse_keepsTheWindow() async throws {
        let sent = try await validatorsAfter([("m2", 2)], in: ["u2", "u1"])
        XCTAssertEqual(sent, [nil, #"W/"one""#])
    }

    /// `URLCache` rendrait les compteurs d'avant sur un 304 : la lecture qui porte la capacité ne le consulte pas.
    func test_request_carryingTheCapability_bypassesTheHTTPCache() async throws {
        let url = try XCTUnwrap(URL(string: "https://example.test/messages"))
        let build = { APIRequestBuilder.request(url: url, method: "GET", clientHeaders: [:], credential: nil, body: nil, headers: nil) }

        XCTAssertEqual(build().cachePolicy, .useProtocolCachePolicy)
        let carrying = await ClientCapabilities.announcing(.liveReceipts) { build() }
        XCTAssertEqual(carrying.cachePolicy, .reloadIgnoringLocalCacheData)
    }

    func test_authenticatedSocket_holds_andItsLossForgets() {
        let served = SocketServedCapabilities(windows: windows)
        let key = HeldMessageWindows.Key(owner: "u1", conversationId: "c1", queryItems: [])

        served.learn([["success": true]])
        XCTAssertNotNil(windows.claim(key))
        served.forget()
        XCTAssertNil(windows.claim(key))
        served.learn([["success": false]])
        XCTAssertNil(windows.claim(key))
    }
}
