import XCTest
@testable import Meeshy
@testable import MeeshySDK

/// Ce que la passerelle a accepté se retient, et cela seulement (#26650).
@MainActor
final class ConfirmedReadReceiptsTests: XCTestCase {

    private static let door = "/conversations/conv-1/receipts"
    private static let alias = "/conversations/conv-1/mark-read"

    @MainActor
    private final class ActiveReader {
        var id = "alice"
    }

    private func makeDefaults() throws -> UserDefaults {
        let suite = "meeshy.tests.confirmed-receipts.\(UUID().uuidString)"
        addTeardownBlock { UserDefaults.standard.removePersistentDomain(forName: suite) }
        return try XCTUnwrap(UserDefaults(suiteName: suite))
    }

    private func makeReceipt(_ messageIds: [String], caughtUpId: String? = nil) -> ReadReceiptContent {
        ReadReceiptContent(messageIds: messageIds, caughtUpId: caughtUpId, languages: nil)
    }

    // MARK: - La mémoire

    func test_confirm_isKeptAcrossARelaunch() throws {
        let defaults = try makeDefaults()
        ConfirmedReadReceipts(defaults: defaults, account: { "alice" }).confirm(makeReceipt(["m1"], caughtUpId: "m1"), in: "conv-1")

        let relaunched = ConfirmedReadReceipts(defaults: defaults, account: { "alice" })

        XCTAssertTrue(relaunched.covers(makeReceipt(["m1"], caughtUpId: "m1"), in: "conv-1"))
        XCTAssertFalse(relaunched.covers(makeReceipt(["m1"], caughtUpId: "m1"), in: "conv-2"))
    }

    func test_covers_anotherAccountOnThisDevice_isFalse() throws {
        let defaults = try makeDefaults()
        ConfirmedReadReceipts(defaults: defaults, account: { "alice" }).confirm(makeReceipt(["m1"], caughtUpId: "m1"), in: "conv-1")

        let bob = ConfirmedReadReceipts(defaults: defaults, account: { "bob" })

        XCTAssertFalse(bob.covers(makeReceipt(["m1"], caughtUpId: "m1"), in: "conv-1"))
    }

    /// Un accusé accepté juste après la déconnexion n'écrit rien pour le compte suivant.
    func test_confirm_signedOut_remembersNothing() throws {
        let defaults = try makeDefaults()

        ConfirmedReadReceipts(defaults: defaults, account: { nil }).confirm(makeReceipt(["m1"]), in: "conv-1")

        XCTAssertNil(defaults.object(forKey: ConfirmedReadReceipts.storageKey))
    }

    func test_purge_leavesNothingOnTheDevice() throws {
        let defaults = try makeDefaults()
        let sut = ConfirmedReadReceipts(defaults: defaults, account: { "alice" })
        sut.confirm(makeReceipt(["m1"], caughtUpId: "m1"), in: "conv-1")

        sut.purge()

        XCTAssertFalse(sut.covers(makeReceipt(["m1"], caughtUpId: "m1"), in: "conv-1"))
        XCTAssertNil(defaults.object(forKey: ConfirmedReadReceipts.storageKey))
    }

    func test_forget_leavesTheOtherConversations() throws {
        let sut = ConfirmedReadReceipts(defaults: try makeDefaults(), account: { "alice" })
        sut.confirm(makeReceipt(["m1"]), in: "conv-1")
        sut.confirm(makeReceipt(["m2"]), in: "conv-2")

        sut.forget("conv-1")

        XCTAssertFalse(sut.covers(makeReceipt(["m1"]), in: "conv-1"))
        XCTAssertTrue(sut.covers(makeReceipt(["m2"]), in: "conv-2"))
    }

    func test_confirm_isBounded_andForgetsTheThreadReadLongestAgo() throws {
        let sut = ConfirmedReadReceipts(defaults: try makeDefaults(), account: { "alice" })

        (0...ConfirmedReadReceipts.threadCapacity).forEach { sut.confirm(makeReceipt(["m1"]), in: "conv-\($0)") }

        XCTAssertFalse(sut.covers(makeReceipt(["m1"]), in: "conv-0"))
        XCTAssertTrue(sut.covers(makeReceipt(["m1"]), in: "conv-\(ConfirmedReadReceipts.threadCapacity)"))
    }

    /// Remonter loin dans l'historique n'efface pas le bas du fil : c'est lui qu'une réouverture remontre.
    func test_confirm_readingFarBack_keepsTheNewestMessages() throws {
        let sut = ConfirmedReadReceipts(defaults: try makeDefaults(), account: { "alice" })
        let ids = (0..<(ConfirmedReadReceipts.readingCapacity * 2)).map { String(format: "%024x", $0) }
        let bottom = Array(ids.suffix(ConfirmedReadReceipts.readingCapacity / 2))
        sut.confirm(makeReceipt(bottom, caughtUpId: bottom.last), in: "conv-1")

        sut.confirm(makeReceipt(Array(ids.prefix(ConfirmedReadReceipts.readingCapacity))), in: "conv-1")

        XCTAssertTrue(sut.covers(makeReceipt(bottom, caughtUpId: bottom.last), in: "conv-1"))
    }

    // MARK: - Le départ de la file

    private func makeRecord(_ payload: MarkAsReadPayload) throws -> OutboxRecord {
        OutboxRecord(
            id: "ofqm_\(payload.clientMutationId)", kind: .markAsRead, conversationId: payload.conversationId,
            clientMessageId: payload.clientMutationId, payload: try JSONEncoder().encode(payload)
        )
    }

    @discardableResult
    private func dispatchReading(
        through api: MockAPIClientForApp, into memory: ConfirmedReadReceipts? = nil
    ) async throws -> ConfirmedReadReceipts {
        let sut = try memory ?? ConfirmedReadReceipts(defaults: makeDefaults(), account: { "alice" })
        let writer = ConversationReceiptWriter(
            api: api, capabilities: GatewayCapabilityMemory(defaults: try makeDefaults()), origin: { "https://gate.test" }
        )
        let record = try makeRecord(MarkAsReadPayload(
            clientMutationId: "cm-1", conversationId: "conv-1", messageIds: ["m1", "m2"],
            language: "fr", messageLanguages: ["m1": "en"], caughtUpToMessageId: "m2"
        ))
        try? await OutboxDispatcher().dispatchMarkAsRead(record, writer: writer) { sut.departing(from: $0) }
        return sut
    }

    private var reading: ReadReceiptContent {
        ReadReceiptContent(messageIds: ["m1", "m2"], caughtUpId: "m2", languages: (language: "fr", exceptions: ["m1": "en"]))
    }

    private var accepted: SimpleAPIResponse { SimpleAPIResponse(success: true, message: nil, error: nil) }

    func test_dispatchMarkAsRead_accepted_confirmsWhatItCarried() async throws {
        let api = MockAPIClientForApp()
        api.stub(Self.door, result: accepted)

        let sut = try await dispatchReading(through: api)

        XCTAssertEqual(api.requestEndpoints, [Self.door])
        XCTAssertTrue(sut.covers(reading, in: "conv-1"))
    }

    /// Une passerelle sans `/receipts` accepte par l'ancien alias : c'est accepté tout autant.
    func test_dispatchMarkAsRead_acceptedByTheFormerAlias_confirmsToo() async throws {
        let api = MockAPIClientForApp()
        api.stubSequence(Self.door, results: [
            MeeshyError.server(statusCode: 404, message: "Route POST:/api/v1\(Self.door) not found")
        ])
        api.stub(Self.alias, result: accepted)

        let sut = try await dispatchReading(through: api)

        XCTAssertEqual(api.requestEndpoints, [Self.door, Self.alias])
        XCTAssertTrue(sut.covers(reading, in: "conv-1"))
    }

    /// La réponse revient après un changement de compte : le suivant n'hérite pas d'une lecture qu'il n'a pas déclarée.
    func test_dispatchMarkAsRead_acceptedAfterAnAccountSwitch_confirmsNothing() async throws {
        let reader = ActiveReader()
        let sut = ConfirmedReadReceipts(defaults: try makeDefaults(), account: { reader.id })
        let api = MockAPIClientForApp()
        api.stub(Self.door, result: accepted)
        api.requestGate = { _ in await MainActor.run { reader.id = "bob" } }

        try await dispatchReading(through: api, into: sut)

        XCTAssertEqual(api.requestEndpoints, [Self.door])
        XCTAssertFalse(sut.covers(reading, in: "conv-1"))
    }

    /// Le fil a été marqué non lu puis rouvert pendant que l'accusé d'avant voyageait : sa réponse ne solde pas ce non-lu.
    func test_dispatchMarkAsRead_acceptedAfterTheThreadReopenedUnread_confirmsNothing() async throws {
        let sut = ConfirmedReadReceipts(defaults: try makeDefaults(), account: { "alice" })
        let api = MockAPIClientForApp()
        api.stub(Self.door, result: accepted)
        api.requestGate = { _ in await MainActor.run { sut.forget("conv-1") } }

        try await dispatchReading(through: api, into: sut)

        XCTAssertEqual(api.requestEndpoints, [Self.door])
        XCTAssertFalse(sut.covers(reading, in: "conv-1"))
    }

    func test_dispatchMarkAsRead_refused_confirmsNothing() async throws {
        let api = MockAPIClientForApp()
        api.errorToThrow = MeeshyError.server(statusCode: 503, message: "Erreur serveur")

        let sut = try await dispatchReading(through: api)

        XCTAssertFalse(sut.covers(reading, in: "conv-1"))
    }

    /// Le 404 d'une conversation disparue vide la file sans que rien n'ait été reçu.
    func test_dispatchMarkAsRead_conversationGone_confirmsNothing() async throws {
        let api = MockAPIClientForApp()
        api.errorToThrow = MeeshyError.server(statusCode: 404, message: "Conversation non trouvée")

        let sut = try await dispatchReading(through: api)

        XCTAssertFalse(sut.covers(reading, in: "conv-1"))
    }
}
