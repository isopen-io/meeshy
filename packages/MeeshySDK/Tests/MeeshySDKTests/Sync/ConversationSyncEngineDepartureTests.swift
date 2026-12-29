import XCTest
@testable import MeeshySDK

/// UNE CONVERSATION QUI SORT DE LA LISTE (#26660).
///
/// La passerelle sert chaque sortie en objet `{ id, conversationId, deletedAt }`.
/// Lue comme une chaîne nue, une seule sortie rendait la page entière illisible :
/// le delta repartait par la route historique, et la relecture complète aussi,
/// pour tout compte qui a déjà quitté une conversation.
///
/// Les corps ci-dessous passent par le VRAI client et son décodeur ; ce que la
/// liste contient après, et les requêtes parties, sont les seuls verdicts.
final class ConversationSyncEngineDepartureTests: XCTestCase {

    /// `GET /sync`, un corps par requête, dans l'ordre.
    private final class SyncRoute: SyncDeltaTransporting, @unchecked Sendable {
        var bodies: [String] = []
        private(set) var requests: [URLRequest] = []

        func executer(_ requete: URLRequest) async throws -> (Data, HTTPURLResponse) {
            requests.append(requete)
            guard !bodies.isEmpty, let url = requete.url,
                  let response = HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: nil)
            else { throw URLError(.notConnectedToInternet) }
            return (Data(bodies.removeFirst().utf8), response)
        }
    }

    private static let activity = "2026-12-20T09:30:00.000Z"
    private static let checkpoint = "2026-12-20T12:00:00.000Z"
    private static let start = "2026-12-20T09:00:00.000Z"

    private var route: SyncRoute!
    private var mockAPI: MockAPIClient!
    private var mockService: MockConversationService!
    private var engine: ConversationSyncEngine!
    private var previousWatermark: Date!

    override func setUp() {
        super.setUp()
        route = SyncRoute()
        mockAPI = MockAPIClient()
        mockAPI.authToken = "jeton-de-test"
        mockService = MockConversationService()
        engine = ConversationSyncEngine(
            cache: .shared,
            conversationService: mockService,
            messageService: MockMessageService(),
            messageSocket: MockMessageSocket(),
            socialSocket: MockSocialSocket(),
            api: mockAPI,
            syncDelta: SyncDeltaClient(baseURL: "https://gate.test/api/v1", transport: route)
        )
        UserDefaults.standard.set(Date(), forKey: "me.meeshy.lastFullReconcileAt")
        previousWatermark = engine.lastSyncTimestamp
        engine.lastSyncTimestamp = Self.date(Self.start)
    }

    override func tearDown() {
        engine.lastSyncTimestamp = previousWatermark
        mockAPI.reset()
        super.tearDown()
    }

    // MARK: - Fabriques

    private static func date(_ iso: String) -> Date {
        WireDate.date(from: iso)!
    }

    /// `syncTombstoneSchema` (`services/gateway/src/routes/sync/schema-shared.ts`).
    private static func departure(_ id: String) -> String {
        """
        { "id": "\(id)", "conversationId": "\(id)", "deletedAt": "2026-12-20T10:00:00.000Z" }
        """
    }

    /// Une ligne maigre ; `isActive: false` est une conversation FERMÉE.
    private static func leanRow(_ id: String, isActive: Bool = true) -> String {
        """
        {
          "id": "\(id)", "type": "group", "identifier": "conv-\(id)", "title": "Groupe \(id)",
          "isActive": \(isActive), "closedAt": \(isActive ? "null" : "\"2026-12-20T09:30:00.000Z\""),
          "memberCount": 3, "participants": [],
          "lastMessageAt": "\(activity)", "createdAt": "2026-08-01T10:00:00.000Z", "updatedAt": "\(activity)"
        }
        """
    }

    /// La ligne de `GET /conversations`, telle que `conversationRow=list` la sert.
    private static func listRow(_ id: String) -> String {
        """
        {
          "id": "\(id)", "type": "group", "identifier": "conv-\(id)", "title": "Groupe \(id)",
          "isActive": true, "memberCount": 3, "unreadCount": 2,
          "lastMessageAt": "2026-12-20T11:00:00.000Z",
          "createdAt": "2026-08-01T10:00:00.000Z", "updatedAt": "2026-12-20T11:00:00.000Z",
          "lastMessage": {
            "id": "m9", "content": "Le train part à 16 h", "createdAt": "2026-12-20T11:00:00.000Z",
            "sender": { "id": "p2", "userId": "u2", "displayName": "Awa" }
          }
        }
        """
    }

    /// Le corps de `GET /sync`. `row` absent : des lignes maigres, celles d'une
    /// passerelle antérieure à #26660 ou de la relecture complète.
    private static func body(
        modified: [String] = [], deleted: [String] = [], row: String? = nil, nextCursor: String? = nil
    ) -> String {
        let anchor = nextCursor.map { "\"\($0)\"" } ?? "null"
        return """
        {
          "success": true,
          "data": {
            "checkpoint": "\(checkpoint)",
            "checkpointSeq": 42,
            "collections": {
              "conversations": {
                \(row.map { "\"row\": \"\($0)\"," } ?? "")
                "added": [],
                "modified": [\(modified.joined(separator: ","))],
                "deleted": [\(deleted.joined(separator: ","))],
                "truncated": \(nextCursor != nil),
                "nextCursor": \(anchor)
              }
            },
            "hasMore": \(nextCursor != nil),
            "nextCursor": \(anchor),
            "hasGap": false,
            "gapAction": null
          }
        }
        """
    }

    private func cacheList(_ ids: [String]) async {
        await CacheCoordinator.shared.conversations.invalidate(for: "list")
        let rows = ids.map { id in
            MeeshyConversation(
                id: id, identifier: "conv-\(id)", type: .group, title: "Groupe \(id)",
                lastMessageAt: Self.date(Self.activity), updatedAt: Self.date(Self.activity)
            )
        }
        try? await CacheCoordinator.shared.conversations.save(rows, for: "list")
    }

    private func listedIds() async -> [String] {
        let rows = await CacheCoordinator.shared.conversations.load(for: "list").snapshot() ?? []
        return rows.map(\.id).sorted()
    }

    /// Aucune relecture de la liste, ni par la route riche ni par la route historique.
    private func assertListWasNotReread(file: StaticString = #filePath, line: UInt = #line) {
        XCTAssertEqual(mockAPI.requestCount, 0, "GET /conversations", file: file, line: line)
        XCTAssertEqual(mockService.listCallCount, 0, "pages historiques", file: file, line: line)
    }

    // MARK: - Le delta

    func test_syncSinceLastCheckpoint_departureBesideAListRow_costsOneRequest() async {
        await cacheList(["c1", "c9"])
        route.bodies = [Self.body(modified: [Self.listRow("c1")], deleted: [Self.departure("c9")], row: "list")]

        let succeeded = await engine.syncSinceLastCheckpoint()

        XCTAssertTrue(succeeded)
        let ids = await listedIds()
        XCTAssertEqual(ids, ["c1"])
        XCTAssertEqual(engine.lastSyncTimestamp, Self.date(Self.checkpoint))
        XCTAssertEqual(route.requests.count, 1)
        assertListWasNotReread()
    }

    func test_syncSinceLastCheckpoint_departureFromAnOlderGateway_costsOneRequest() async {
        await cacheList(["c1", "c9"])
        route.bodies = [Self.body(deleted: [Self.departure("c9")])]

        let succeeded = await engine.syncSinceLastCheckpoint()

        XCTAssertTrue(succeeded)
        let ids = await listedIds()
        XCTAssertEqual(ids, ["c1"])
        XCTAssertEqual(engine.lastSyncTimestamp, Self.date(Self.checkpoint))
        XCTAssertEqual(route.requests.count, 1)
        assertListWasNotReread()
    }

    /// Avant #26643, une ancienne participation close annonçait la sortie d'une
    /// conversation où le lecteur siège encore. La même page sert sa ligne
    /// active : elle reste, et la vraie sortie voisine part.
    func test_syncSinceLastCheckpoint_olderGatewayServesTheRowItAnnouncesGone_keepsIt() async {
        await cacheList(["c1", "c9"])
        route.bodies = [Self.body(
            modified: [Self.leanRow("c1")], deleted: [Self.departure("c1"), Self.departure("c9")]
        )]

        let succeeded = await engine.syncSinceLastCheckpoint()

        XCTAssertTrue(succeeded)
        let ids = await listedIds()
        XCTAssertEqual(ids, ["c1"])
        assertListWasNotReread()
    }

    /// La passerelle qui sert la ligne de liste ne se trompe plus : la même
    /// contradiction y est un départ survenu pendant la lecture.
    func test_syncSinceLastCheckpoint_departureDuringTheRead_wins() async {
        await cacheList(["c1", "c2"])
        route.bodies = [Self.body(modified: [Self.listRow("c1")], deleted: [Self.departure("c1")], row: "list")]

        _ = await engine.syncSinceLastCheckpoint()

        let ids = await listedIds()
        XCTAssertEqual(ids, ["c2"])
    }

    // MARK: - La relecture complète

    /// Depuis l'époque, la passerelle annonce TOUTES les sorties du compte, dont
    /// celles de conversations retrouvées depuis (passerelle ancienne).
    func test_fullSync_accountThatAlreadyLeftAConversation_staysOnSync() async {
        await cacheList(["c1", "c9"])
        route.bodies = [Self.body(
            modified: [Self.leanRow("c1")], deleted: [Self.departure("c9"), Self.departure("c1")]
        )]

        let succeeded = await engine.fullSync()

        XCTAssertTrue(succeeded)
        let ids = await listedIds()
        XCTAssertEqual(ids, ["c1"])
        XCTAssertEqual(engine.lastSyncTimestamp, Self.date(Self.checkpoint))
        XCTAssertEqual(route.requests.count, 1)
        assertListWasNotReread()
    }

    /// La route historique ne sert pas une conversation fermée ; `/sync` la sert
    /// `isActive: false`. La liste relue est la même.
    func test_fullSync_closedConversation_leavesTheList() async {
        await cacheList(["c1", "c9"])
        route.bodies = [Self.body(modified: [Self.leanRow("c1"), Self.leanRow("c9", isActive: false)])]

        let succeeded = await engine.fullSync()

        XCTAssertTrue(succeeded)
        let ids = await listedIds()
        XCTAssertEqual(ids, ["c1"])
        assertListWasNotReread()
    }

    /// Une conversation servie par la première page puis quittée avant la
    /// seconde ne reste pas jusqu'à la relecture complète suivante.
    func test_fullSync_departureBetweenTwoPages_isApplied() async {
        await cacheList(["c1", "c5"])
        route.bodies = [
            Self.body(modified: [Self.leanRow("c1"), Self.leanRow("c5")], nextCursor: "ancre-p1"),
            Self.body(deleted: [Self.departure("c5")]),
        ]

        let succeeded = await engine.fullSync()

        XCTAssertTrue(succeeded)
        let ids = await listedIds()
        XCTAssertEqual(ids, ["c1"])
        XCTAssertEqual(route.requests.count, 2)
        assertListWasNotReread()
    }

    /// Fermée entre deux pages, elle est resservie `isActive: false` : la
    /// dernière ligne servie gagne, le filigrane passant au-delà.
    func test_fullSync_closureBetweenTwoPages_isApplied() async {
        await cacheList(["c1", "c5"])
        route.bodies = [
            Self.body(modified: [Self.leanRow("c1"), Self.leanRow("c5")], nextCursor: "ancre-p1"),
            Self.body(modified: [Self.leanRow("c5", isActive: false)]),
        ]

        let succeeded = await engine.fullSync()

        XCTAssertTrue(succeeded)
        let ids = await listedIds()
        XCTAssertEqual(ids, ["c1"])
        assertListWasNotReread()
    }

    /// Une page n'est pas la liste : les plus ANCIENNES conversations viennent
    /// d'abord. Écrite seule, elle retirait les récentes de l'écran jusqu'à la
    /// page suivante, et pour de bon quand celle-ci ne venait pas.
    func test_fullSync_secondPageFails_keepsTheWholeList() async {
        await cacheList(["c1", "c5"])
        route.bodies = [Self.body(modified: [Self.leanRow("c1")], nextCursor: "ancre-p1")]

        let succeeded = await engine.fullSync()

        XCTAssertFalse(succeeded)
        XCTAssertEqual(route.requests.count, 2)
        let ids = await listedIds()
        XCTAssertEqual(ids, ["c1", "c5"])
        XCTAssertEqual(engine.lastSyncTimestamp, Self.date(Self.start))
        assertListWasNotReread()
    }

    /// Le filigrane passe au-delà de la sortie : aucun rattrapage ne l'annoncera
    /// plus. La relecture oublie donc le fil, comme un rattrapage ; celui de la
    /// conversation que l'ancienne passerelle dit partie à tort reste.
    func test_fullSync_departure_forgetsItsThreadOnly() async throws {
        await cacheList(["c1", "c9"])
        for id in ["c1", "c9"] {
            try await CacheCoordinator.shared.messages.save([TestFactories.makeMessage(conversationId: id)], for: id)
        }
        route.bodies = [Self.body(
            modified: [Self.leanRow("c1")], deleted: [Self.departure("c9"), Self.departure("c1")]
        )]

        _ = await engine.fullSync()

        let left = await CacheCoordinator.shared.messages.load(for: "c9").snapshot()
        let kept = await CacheCoordinator.shared.messages.load(for: "c1").snapshot()
        XCTAssertNil(left)
        XCTAssertEqual(kept?.count, 1)
    }

    /// Un `seq` trop ancien fait répondre des collections VIDES (`hasGap`).
    /// Annoncé par la relecture complète, il viderait la liste ; depuis
    /// l'époque, il n'y a pas de trou à calculer. Le rattrapage, lui, l'annonce.
    func test_fullSync_neverAnnouncesTheSequence_theDeltaDoes() async {
        await SyncSeqTracker.shared.reset()
        await SyncSeqTracker.shared.observe(7)
        await cacheList(["c1"])
        route.bodies = [Self.body(modified: [Self.leanRow("c1")]), Self.body()]

        _ = await engine.fullSync()
        _ = await engine.syncSinceLastCheckpoint()
        await SyncSeqTracker.shared.reset()

        let announced = route.requests.map { request in
            request.url
                .flatMap { URLComponents(url: $0, resolvingAgainstBaseURL: false)?.queryItems }?
                .first { $0.name == "seq" }?.value
        }
        XCTAssertEqual(announced, [nil, "7"])
    }
}
