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
            "deleted": [{ "id": "c9", "conversationId": "c9", "deletedAt": "2026-09-04T11:30:00.000Z" }] } } }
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

    /// Une page suivante passe par la même complétion : sa relecture entière
    /// redemande CETTE page, jamais la première.
    func test_changes_unresolvedPeopleOnALaterPage_rereadsThatPage() async {
        let client = MockSync()
        client.scripte = .delta(json: Self.delta(row: "list"), validateur: nil)
        let list = ConversationListDelta(api: MockAPIClient(), client: client, identities: StubHydrator(refusals: 1))

        let outcome = await list.changes(
            since: "2026-09-04T10:00:00.000Z", cursor: "ancre-p2", validator: nil, credential: .membre(jeton: "jeton")
        )

        guard case .delta = outcome else { return XCTFail("la relecture entière devait suffire") }
        XCTAssertEqual(client.demandes.map(\.cursor), ["ancre-p2", "ancre-p2"])
    }
}
