import Combine
import XCTest
@testable import MeeshySDK

/// #26643 — un message pour une conversation absente de la liste : le delta la rend, sa fiche ne se lit qu'à défaut.
final class UnlistedConversationArrivalTests: XCTestCase {

    private typealias MockSync = ConversationSyncEngineDeltaViaSyncTests.MockSyncDeltaClient

    private var api: MockAPIClient!
    private var sync: MockSync!
    private var service: MockConversationService!
    private var socket: MockMessageSocket!
    private var engine: ConversationSyncEngine!

    override func setUp() async throws {
        try await super.setUp()
        api = MockAPIClient()
        api.authToken = "jeton-de-test"
        sync = MockSync()
        service = MockConversationService()
        service.getByIdResult = .success(try Self.row(id: "c-new"))
        socket = MockMessageSocket()
        engine = ConversationSyncEngine(
            cache: .shared, conversationService: service, messageService: MockMessageService(),
            messageSocket: socket, socialSocket: MockSocialSocket(), api: api, syncDelta: sync
        )
        UserDefaults.standard.set(Date(), forKey: "me.meeshy.lastFullReconcileAt")
        await hold([MeeshyConversation(id: "c-old", identifier: "ancienne", type: .group)])
        await engine.startSocketRelay()
    }

    override func tearDown() async throws {
        await engine.stopSocketRelay()
        await CacheCoordinator.shared.conversations.invalidate(for: "list")
        api.reset()
        try await super.tearDown()
    }

    private func hold(_ list: [MeeshyConversation]) async {
        await CacheCoordinator.shared.conversations.invalidate(for: "list")
        guard !list.isEmpty else { return }
        try? await CacheCoordinator.shared.conversations.save(list, for: "list")
    }

    private static func rowJSON(id: String) -> String {
        """
        { "id": "\(id)", "type": "group", "identifier": "\(id)", "title": "Neuve", "isActive": true, "unreadCount": 1,
          "lastMessageAt": "2026-09-04T11:59:00.000Z", "createdAt": "2026-09-04T11:58:00.000Z",
          "updatedAt": "2026-09-04T11:59:30.000Z" }
        """
    }

    private static func row(id: String) throws -> APIConversation {
        try MeeshyCoders.decoder(.api).decode(APIConversation.self, from: Data(rowJSON(id: id).utf8))
    }

    private func delta(added: [String]) -> MockSync.Scripte {
        .delta(json: """
        { "checkpoint": "2026-09-04T12:00:00.000Z", "hasGap": false, "hasMore": false,
          "collections": { "conversations": { "row": "list", "modified": [], "deleted": [],
            "added": [\(added.map(Self.rowJSON(id:)).joined(separator: ","))] } } }
        """, validateur: nil)
    }

    private func arrive(_ messageIds: String...) {
        messageIds.forEach {
            socket.messageReceived.send(TestFactories.makeAPIMessage(id: $0, conversationId: "c-new", senderId: "u-other"))
        }
    }

    private func waitUntilListed() async throws -> [String] {
        for _ in 0..<100 {
            let ids = await CacheCoordinator.shared.conversations.load(for: "list").snapshot()?.map(\.id) ?? []
            if ids.contains("c-new") { return ids }
            try await Task.sleep(nanoseconds: 20_000_000)
        }
        return []
    }

    func test_theDeltaBringsTheRow_theSheetIsNotRead() async throws {
        sync.scripte = delta(added: ["c-new"])

        arrive("m1")

        let listed = try await waitUntilListed()
        XCTAssertEqual(Set(listed), ["c-old", "c-new"])
        XCTAssertEqual(service.getByIdRequests, [])
        XCTAssertEqual(sync.demandes.count, 1)
    }

    func test_twoMessagesInARow_oneDelta() async throws {
        sync.scripte = delta(added: ["c-new"])

        arrive("m1", "m2")

        _ = try await waitUntilListed()
        try await Task.sleep(nanoseconds: 100_000_000)
        XCTAssertEqual(sync.demandes.count, 1)
        XCTAssertEqual(service.getByIdRequests, [])
    }

    func test_theDeltaSaysNothing_theSheetIsRead() async throws {
        sync.scripte = delta(added: [])

        arrive("m1")

        let listed = try await waitUntilListed()
        XCTAssertEqual(Set(listed), ["c-old", "c-new"])
        XCTAssertEqual(service.getByIdRequests, ["c-new"])
    }

    /// Sans liste tenue, le delta relirait tout depuis l'époque pour une seule ligne.
    func test_emptyList_readsTheSheetAlone() async throws {
        await hold([])

        arrive("m1")

        let listed = try await waitUntilListed()
        XCTAssertEqual(listed, ["c-new"])
        XCTAssertEqual(sync.demandes.count, 0)
        XCTAssertEqual(service.getByIdRequests, ["c-new"])
    }
}
