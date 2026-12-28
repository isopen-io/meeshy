import XCTest
@testable import MeeshySDK

/// Les lignes complètes de `/sync` (#26660) portent les personnes réduites de
/// `GET /conversations` : elles passent par la même complétion, avec la même
/// issue quand une personne reste introuvable.
final class ConversationListDeltaTests: XCTestCase {

    private typealias MockSync = ConversationSyncEngineDeltaViaSyncTests.MockSyncDeltaClient

    /// Complète ou refuse, et compte ce qu'on lui a demandé.
    private final class StubHydrator: ConversationIdentityHydrating, @unchecked Sendable {
        var refusals: Int
        private(set) var seen: [[String]] = []
        init(refusals: Int = 0) { self.refusals = refusals }

        func hydrate(_ conversations: [APIConversation]) async throws -> [APIConversation] {
            seen.append(conversations.map(\.id))
            guard refusals == 0 else {
                refusals -= 1
                throw IdentityResolutionError(unresolvedIds: ["ada"])
            }
            return conversations.map { row in
                var completed = row
                completed.participants = []
                return completed
            }
        }
    }

    private static func delta(row: String?) -> String {
        let shape = row.map { "\"row\": \"\($0)\"," } ?? ""
        return """
        { "checkpoint": "2026-09-04T12:00:00.000Z", "hasGap": false, "hasMore": false,
          "collections": { "conversations": { \(shape)
            "added": [{ "id": "c2", "type": "group", "createdAt": "2026-09-01T10:00:00.000Z" }],
            "modified": [{ "id": "c1", "type": "group", "createdAt": "2026-08-01T10:00:00.000Z" }],
            "deleted": ["c9"] } } }
        """
    }

    private func read(row: String?, hydrator: StubHydrator) async -> (outcome: SyncDeltaOutcome<APIConversation>, requests: Int) {
        let client = MockSync()
        client.scripte = .delta(json: Self.delta(row: row), validateur: "\"v1\"")
        let list = ConversationListDelta(api: MockAPIClient(), client: client, identities: hydrator)
        let outcome = await list.changes(
            since: "2026-09-04T10:00:00.000Z", validator: nil, credential: .membre(jeton: "jeton")
        )
        return (outcome, client.demandes.count)
    }

    func test_changes_listRows_areCompletedInPlace() async throws {
        let (outcome, requests) = await read(row: "list", hydrator: StubHydrator())

        guard case let .delta(delta, etag) = outcome else { return XCTFail("un delta était attendu") }
        let collection = try XCTUnwrap(delta.collections["conversations"])
        XCTAssertEqual(requests, 1)
        XCTAssertEqual(etag, "\"v1\"")
        XCTAssertEqual(collection.added.map(\.id), ["c2"])
        XCTAssertEqual(collection.modified.map(\.id), ["c1"])
        XCTAssertEqual((collection.added + collection.modified).map { $0.participants?.count }, [0, 0])
        XCTAssertEqual(collection.deleted, ["c9"])
    }

    func test_changes_olderGateway_leavesTheLeanRowsAlone() async throws {
        let hydrator = StubHydrator()

        let (outcome, _) = await read(row: nil, hydrator: hydrator)

        guard case let .delta(delta, _) = outcome else { return XCTFail("un delta était attendu") }
        let collection = try XCTUnwrap(delta.collections["conversations"])
        XCTAssertFalse(collection.servesListRows)
        XCTAssertEqual(collection.modified.map(\.id), ["c1"])
        XCTAssertEqual(hydrator.seen, [[]])
    }

    func test_changes_unresolvedPeople_rereadsOnce_thenFallsBackToTheRichRoute() async {
        let (recovered, secondRead) = await read(row: "list", hydrator: StubHydrator(refusals: 1))
        let (silent, _) = await read(row: "list", hydrator: StubHydrator(refusals: 2))

        XCTAssertEqual(secondRead, 2)
        guard case .delta = recovered else { return XCTFail("la relecture entière devait suffire") }
        guard case .muet = silent else { return XCTFail("une personne sans nom ne s'écrit jamais dans la liste") }
    }

    // MARK: - La suite d'une page (#26643)

    private func pages(_ count: Int, sameCursor: Bool = false) async -> (SyncDeltaOutcome<APIConversation>, Int) {
        let client = MockSync()
        client.suite = (0..<count).map { index in
            .delta(json: """
            { "checkpoint": "2026-09-04T12:0\(index % 10):00.000Z", "hasGap": false, "hasMore": true,
              "collections": { "conversations": { "row": "list", "truncated": true,
                "nextCursor": "\(sameCursor ? "fixe" : "a\(index)")",
                "added": [], "deleted": \(index == 1 ? "[\"c0\"]" : "[]"),
                "modified": [{ "id": "c\(index)", "type": "group", "createdAt": "2026-08-01T10:00:00.000Z" }] } } }
            """, validateur: "\"v\(index)\"")
        }
        let list = ConversationListDelta(api: MockAPIClient(), client: client, identities: StubHydrator())
        let outcome = await list.changes(since: "2026-09-04T10:00:00.000Z", validator: nil, credential: .membre(jeton: "jeton"))
        return (outcome, client.demandes.count)
    }

    func test_changes_beyondTheBound_staysIncomplete_andLaterPagesWin() async throws {
        let (outcome, requests) = await pages(9)

        guard case let .delta(delta, etag) = outcome else { return XCTFail("un delta était attendu") }
        let collection = try XCTUnwrap(delta.collections["conversations"])
        XCTAssertEqual(requests, ConversationListDelta.maxPages)
        XCTAssertTrue(delta.hasMore, "le plein reprend")
        XCTAssertNil(etag)
        XCTAssertEqual(collection.modified.map(\.id), ["c1", "c2", "c3", "c4"], "c0, retirée en page 2, ne revient pas")
        XCTAssertEqual(collection.deleted, ["c0"])
    }

    /// Une passerelle qui rend toujours la même ancre (membres illisibles) ne fait pas tourner l'appareil en rond.
    func test_changes_cursorThatDoesNotMove_stops() async {
        let (outcome, requests) = await pages(9, sameCursor: true)

        guard case let .delta(delta, _) = outcome else { return XCTFail("un delta était attendu") }
        XCTAssertEqual(requests, 2)
        XCTAssertTrue(delta.hasMore)
    }
}
