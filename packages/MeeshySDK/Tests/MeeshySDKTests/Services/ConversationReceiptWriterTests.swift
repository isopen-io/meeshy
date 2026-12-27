import Foundation
import Testing
@testable import MeeshySDK

/// #26650 — les accusés passent par `POST /conversations/:id/receipts`. Une passerelle qui ne la sert pas répond un 404
/// de ROUTE : l'accusé part par l'ancien alias, et ce serveur n'est plus sondé tant que l'absence tient.
@Suite("ConversationReceiptWriter")
struct ConversationReceiptWriterTests {

    private struct Seen: Encodable {
        let messageIds: [String]
        let caughtUpToMessageId: String?
    }

    private static let door = "/conversations/c1/receipts"
    private static let alias = "/conversations/c1/mark-read"
    private static let routeAbsent = MeeshyError.server(
        statusCode: 404, message: "Route POST:/api/v1/conversations/c1/receipts not found")

    private let api = MockAPIClient()
    private let sut: ConversationReceiptWriter

    init() throws {
        let suite = "ConversationReceiptWriterTests.\(UUID().uuidString)"
        let memory = GatewayCapabilityMemory(defaults: try #require(UserDefaults(suiteName: suite)))
        sut = ConversationReceiptWriter(api: api, capabilities: memory, origin: { "https://gate.test" })
        let ok = SimpleAPIResponse(success: true, message: nil, error: nil)
        for path in [Self.door, Self.alias, "/conversations/c1/mark-as-received"] { api.stub(path, result: ok) }
    }

    @Test func read_carriesItsKindAndWhatWasSeen_inOneRequest() async throws {
        try await sut.write(.read, conversationId: "c1", detail: Seen(messageIds: ["m1", "m2"], caughtUpToMessageId: "m2"))

        #expect(api.requests.map(\.endpoint) == [Self.door])
        let body = try #require(api.lastRequest?.bodyJSON)
        #expect(Set(body.keys) == ["type", "messageIds", "caughtUpToMessageId"])
        #expect(body["type"] as? String == "read")
        #expect(body["messageIds"] as? [String] == ["m1", "m2"])
        #expect(body["caughtUpToMessageId"] as? String == "m2")
    }

    @Test func withoutDetail_theBodyStillNamesItsKind() async throws {
        try await sut.write(.received, conversationId: "c1")

        #expect(api.requests.map(\.endpoint) == [Self.door])
        #expect(api.lastRequest?.bodyJSON as? [String: String] == ["type": "received"])
    }

    @Test func anAbsentRoute_fallsBackOnTheAlias_thenGoesStraightToIt() async throws {
        api.stubError(Self.door, error: Self.routeAbsent)
        let seen = Seen(messageIds: ["m1"], caughtUpToMessageId: nil)

        try await sut.write(.read, conversationId: "c1", detail: seen)
        try await sut.write(.read, conversationId: "c1", detail: seen)

        #expect(api.requests.map(\.endpoint) == [Self.door, Self.alias, Self.alias])
        #expect(Set((api.lastRequest?.bodyJSON ?? [:]).keys) == ["messageIds"], "l'alias refuse la clé `type`")
    }

    @Test func aConversationThatIsGone_surfacesItsOwn404_withoutTouchingTheAlias() async throws {
        api.stubError(Self.door, error: MeeshyError.server(statusCode: 404, message: "Conversation non trouvée"))

        await #expect(throws: MeeshyError.self) { try await sut.write(.read, conversationId: "c1") }
        #expect(api.requests.map(\.endpoint) == [Self.door])
    }

    @Test func aPassingFailure_isNeitherAnAbsenceNorAFallback() async throws {
        api.stubError(Self.door, error: MeeshyError.server(statusCode: 503, message: "Erreur serveur"))

        await #expect(throws: MeeshyError.self) { try await sut.write(.received, conversationId: "c1") }
        #expect(api.requests.map(\.endpoint) == [Self.door])
    }
}
