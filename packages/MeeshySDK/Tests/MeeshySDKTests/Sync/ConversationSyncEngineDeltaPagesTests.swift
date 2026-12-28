import XCTest
@testable import MeeshySDK

/// UN DELTA DE PLUS DE 100 CONVERSATIONS (#26660).
///
/// `GET /sync?conversationRow=list` rend au plus 100 lignes par page ; le reste se
/// lit par `nextCursor`. Le delta s'arrêtait à la première page et relisait TOUTE
/// la liste.
///
/// Les corps sont ceux de la passerelle et passent par le VRAI client ; les
/// requêtes parties, la liste et le filigrane sont les seuls verdicts.
final class ConversationSyncEngineDeltaPagesTests: XCTestCase {

    /// `GET /sync`, une réponse par requête, dans l'ordre. Épuisée : réseau perdu.
    private final class SyncRoute: SyncDeltaTransporting, @unchecked Sendable {
        enum Answer { case page(String, etag: String? = nil), refusal(status: Int) }

        var answers: [Answer] = []
        /// Ce qui se passe pendant que la requête de ce rang (1, 2…) est en vol.
        var during: [Int: @Sendable () async -> Void] = [:]
        private(set) var requests: [URLRequest] = []

        func executer(_ requete: URLRequest) async throws -> (Data, HTTPURLResponse) {
            requests.append(requete)
            await during[requests.count]?()
            guard !answers.isEmpty, let url = requete.url else { throw URLError(.notConnectedToInternet) }
            switch answers.removeFirst() {
            case let .page(body, etag):
                return (Data(body.utf8), Self.response(url, 200, etag.map { ["Etag": $0] }))
            case let .refusal(status):
                return (Data(#"{ "success": false, "error": { "code": "REFUSED" } }"#.utf8), Self.response(url, status, nil))
            }
        }

        private static func response(_ url: URL, _ status: Int, _ headers: [String: String]?) -> HTTPURLResponse {
            HTTPURLResponse(url: url, statusCode: status, httpVersion: nil, headerFields: headers)!
        }

        /// La valeur d'un paramètre, requête par requête.
        func sent(_ name: String) -> [String?] {
            requests.map { request in
                request.url
                    .flatMap { URLComponents(url: $0, resolvingAgainstBaseURL: false)?.queryItems }?
                    .first { $0.name == name }?.value
            }
        }

        var validators: [String?] { requests.map { $0.value(forHTTPHeaderField: "if-none-match") } }
    }

    private static let start = "2026-12-01T00:00:00.000Z"
    private static let checkpoint = "2026-12-20T12:00:00.000Z"
    private static let epoch = "1970-01-01T00:00:00.000Z"
    /// Tel que `encodeSyncCursor` l'écrit (`routes/sync/cursor.ts`).
    private static let cursor =
        "eyJ2IjoxLCJjIjp7InUiOiIyMDI2LTEyLTIwVDEwOjAxOjM5LjAwMFoiLCJpIjoiNTA3ZjFmNzdiY2Y4NmNkNzk5NDMxMDYzIn19"

    private let account = Locked("u1")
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
        let account = account
        engine = ConversationSyncEngine(
            cache: .shared,
            conversationService: mockService,
            messageService: MockMessageService(),
            messageSocket: MockMessageSocket(),
            socialSocket: MockSocialSocket(),
            api: mockAPI,
            syncDelta: SyncDeltaClient(baseURL: "https://gate.test/api/v1", transport: route),
            currentUserId: { account.read { $0 } }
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

    /// La ligne de `GET /conversations`, telle que `conversationRow=list` la sert.
    private static func listRow(_ id: String, preview: String = "Le train part à 16 h") -> String {
        """
        {
          "id": "\(id)", "identifier": "conv-\(id)", "title": "Groupe \(id)", "description": null, "type": "group",
          "avatar": null, "banner": null, "isActive": true, "communityId": null, "memberCount": 2,
          "lastMessage": {
            "id": "\(id)-last", "content": "\(preview)", "senderId": "\(id)-p2", "messageType": "text",
            "createdAt": "2026-12-20T10:00:00.000Z", "expiresAt": null, "ephemeralDuration": null,
            "isViewOnce": false, "isBlurred": false, "effectFlags": 0, "viewOnceConsumed": false,
            "isEncrypted": false, "isForwarded": false, "systemEvent": null, "callSummary": null,
            "sender": { "id": "\(id)-p2", "userId": "u2", "displayName": "Awa", "isOnline": false, "type": "user" },
            "attachments": [], "_count": { "attachments": 0 }
          },
          "lastReaction": null, "activeCall": null,
          "lastMessageAt": "2026-12-20T10:00:00.000Z", "listRankAt": "2026-12-20T10:00:00.000Z",
          "lastMessageOriginalLanguage": "fr", "lastMessageTranslations": null,
          "createdAt": "2026-01-01T00:00:00.000Z", "updatedAt": "2026-12-20T10:00:00.000Z", "unreadCount": 2,
          "participants": [], "viewerWriteRestriction": null, "messageRequest": null, "currentUserRole": "member",
          "currentUserJoinedAt": "2026-01-01T00:00:00.000Z", "defaultWriteRole": "everyone",
          "isAnnouncementChannel": false, "slowModeSeconds": 0, "autoTranslateEnabled": true,
          "encryptionMode": null, "encryptionEnabledAt": null, "userPreferences": []
        }
        """
    }

    /// La ligne maigre d'une passerelle antérieure à #26660, et celle de la
    /// relecture complète.
    private static func leanRow(_ id: String) -> String {
        """
        {
          "id": "\(id)", "type": "group", "identifier": "conv-\(id)", "title": "Groupe \(id)", "isActive": true,
          "memberCount": 2, "participants": [], "lastMessageAt": "2026-11-20T10:00:00.000Z",
          "createdAt": "2026-01-01T00:00:00.000Z", "updatedAt": "2026-11-20T10:00:00.000Z"
        }
        """
    }

    private static func departure(_ id: String) -> String {
        """
        { "id": "\(id)", "conversationId": "\(id)", "deletedAt": "2026-12-20T10:00:00.000Z" }
        """
    }

    /// Le corps de `GET /sync`. Une page coupée ou un trou rend le `since` reçu
    /// pour `checkpoint` : la passerelle n'affirme pas une couverture qu'elle n'a
    /// pas démontrée.
    private static func body(
        rows: [String] = [], deleted: [String] = [], row: String? = "list",
        nextCursor: String? = nil, truncated: Bool? = nil, hasGap: Bool = false
    ) -> String {
        let cut = truncated ?? (nextCursor != nil)
        let anchor = nextCursor.map { "\"\($0)\"" } ?? "null"
        return """
        {
          "success": true,
          "data": {
            "checkpoint": "\(cut || hasGap ? start : checkpoint)",
            "checkpointSeq": 42,
            "collections": {
              "conversations": {
                "added": [], "modified": [\(rows.joined(separator: ","))], "deleted": [\(deleted.joined(separator: ","))],
                "truncated": \(cut), "nextCursor": \(anchor)\(row.map { ", \"row\": \"\($0)\"" } ?? "")
              }
            },
            "hasMore": \(cut), "nextCursor": \(anchor),
            "hasGap": \(hasGap), "gapAction": \(hasGap ? "\"full_resync_required\"" : "null")
          }
        }
        """
    }

    private func cacheList(_ ids: [String]) async {
        await CacheCoordinator.shared.conversations.invalidate(for: "list")
        let rows = ids.map { id in
            var row = MeeshyConversation(
                id: id, identifier: "conv-\(id)", type: .group, title: "Groupe \(id)",
                lastMessageAt: Self.date("2026-11-20T10:00:00.000Z"), updatedAt: Self.date("2026-11-20T10:00:00.000Z")
            )
            row.lastMessagePreview = "Avant l'absence"
            return row
        }
        try? await CacheCoordinator.shared.conversations.save(rows, for: "list")
    }

    private func listed() async -> [String: MeeshyConversation] {
        let rows = await CacheCoordinator.shared.conversations.load(for: "list").snapshot() ?? []
        return Dictionary(rows.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
    }

    /// Un `message:new` qui repeint sa ligne pendant qu'une page est en vol.
    private static func arrival(on id: String) -> @Sendable () async -> Void {
        {
            await CacheCoordinator.shared.conversations.update(for: "list") { rows in
                rows.map { row in
                    guard row.id == id else { return row }
                    var painted = row
                    painted.lastMessagePreview = "Reçu pendant la lecture"
                    return painted
                }
            }
        }
    }

    /// Aucune relecture de la liste, ni entière ni par la route riche.
    private func assertListWasNotReread(file: StaticString = #filePath, line: UInt = #line) {
        XCTAssertFalse(route.sent("since").contains(Self.epoch), "relecture complète par /sync", file: file, line: line)
        XCTAssertEqual(mockAPI.requestCount, 0, "GET /conversations", file: file, line: line)
        XCTAssertEqual(mockService.listCallCount, 0, "pages historiques", file: file, line: line)
    }

    // MARK: - Le curseur suivi

    func test_syncSinceLastCheckpoint_moreThanOneHundredChanges_costsOneRequestPerPage() async {
        let changed = (0...100).map { "c\($0)" }
        await cacheList(changed + ["calme"])
        route.answers = [
            .page(Self.body(rows: changed.prefix(100).map { Self.listRow($0) }, nextCursor: Self.cursor)),
            .page(Self.body(rows: changed.suffix(1).map { Self.listRow($0) })),
        ]

        let succeeded = await engine.syncSinceLastCheckpoint()

        XCTAssertTrue(succeeded)
        XCTAssertEqual(route.requests.count, 2)
        XCTAssertEqual(route.sent("cursor"), [nil, Self.cursor])
        XCTAssertEqual(route.sent("since"), [Self.start, Self.start])
        XCTAssertEqual(route.sent("conversationRow"), ["list", "list"])
        assertListWasNotReread()
        XCTAssertEqual(engine.lastSyncTimestamp, Self.date(Self.checkpoint))
        let list = await listed()
        XCTAssertEqual(list.count, 102)
        XCTAssertEqual(changed.filter { list[$0]?.lastMessagePreview != "Le train part à 16 h" }, [])
        XCTAssertEqual(list["calme"]?.lastMessagePreview, "Avant l'absence")
    }

    /// L'`ETag` d'une page ne dit rien des autres : le delta suivant ne le
    /// présente pas, et la deuxième page ne présente pas celui du précédent.
    func test_syncSinceLastCheckpoint_severalPages_noneOfTheirValidatorsIsPresented() async {
        await cacheList(["c1", "c2"])
        route.answers = [
            .page(Self.body(rows: [Self.listRow("c1")]), etag: "\"seule\""),
            .page(Self.body(rows: [Self.listRow("c1")], nextCursor: Self.cursor), etag: "\"p1\""),
            .page(Self.body(rows: [Self.listRow("c2")]), etag: "\"p2\""),
            .page(Self.body(), etag: "\"vide\""),
        ]

        for _ in 0..<3 {
            engine.requestReconnectCatchUp()
            await engine.syncSinceLastCheckpoint()
        }

        XCTAssertEqual(route.validators, [nil, "\"seule\"", nil, nil])
        assertListWasNotReread()
    }

    // MARK: - Ce qui bouge d'une page à l'autre

    func test_syncSinceLastCheckpoint_departureBetweenTwoPages_leavesTheListAndForgetsItsThread() async throws {
        await cacheList(["c1", "c2"])
        try await CacheCoordinator.shared.messages.save([TestFactories.makeMessage(conversationId: "c1")], for: "c1")
        route.answers = [
            .page(Self.body(rows: [Self.listRow("c1")], nextCursor: Self.cursor)),
            .page(Self.body(rows: [Self.listRow("c2")], deleted: [Self.departure("c1")])),
        ]

        await engine.syncSinceLastCheckpoint()

        let list = await listed()
        XCTAssertEqual(list.keys.sorted(), ["c2"])
        let thread = await CacheCoordinator.shared.messages.load(for: "c1").snapshot()
        XCTAssertNil(thread)
        assertListWasNotReread()
    }

    func test_syncSinceLastCheckpoint_returnBetweenTwoPages_staysInTheList() async throws {
        await cacheList(["c1", "c2"])
        try await CacheCoordinator.shared.messages.save([TestFactories.makeMessage(conversationId: "c1")], for: "c1")
        route.answers = [
            .page(Self.body(rows: [Self.listRow("c2")], deleted: [Self.departure("c1")], nextCursor: Self.cursor)),
            .page(Self.body(rows: [Self.listRow("c1")])),
        ]

        await engine.syncSinceLastCheckpoint()

        let list = await listed()
        XCTAssertEqual(list.keys.sorted(), ["c1", "c2"])
        let thread = await CacheCoordinator.shared.messages.load(for: "c1").snapshot()
        XCTAssertEqual(thread?.count, 1)
        assertListWasNotReread()
    }

    /// Chaque page se compare à la liste d'avant SA demande : la première ne
    /// recouvre pas ce qui arrive pendant la deuxième, et la deuxième, lue après
    /// l'arrivée, fait foi sur la sienne.
    func test_syncSinceLastCheckpoint_messageAppliedDuringTheRead_isNotCoveredByAnOlderPage() async {
        await cacheList(["c1", "c2"])
        route.answers = [
            .page(Self.body(rows: [Self.listRow("c1")], nextCursor: Self.cursor)),
            .page(Self.body(rows: [Self.listRow("c2")])),
        ]
        route.during = [1: Self.arrival(on: "c2"), 2: Self.arrival(on: "c1")]

        await engine.syncSinceLastCheckpoint()

        let list = await listed()
        XCTAssertEqual(list["c1"]?.lastMessagePreview, "Reçu pendant la lecture")
        XCTAssertEqual(list["c2"]?.lastMessagePreview, "Le train part à 16 h")
    }

    func test_syncSinceLastCheckpoint_accountChangesDuringTheRead_stopsAndWritesNothing() async {
        await cacheList(["c1", "c2"])
        route.answers = [
            .page(Self.body(rows: [Self.listRow("c1")], nextCursor: Self.cursor)),
            .page(Self.body(rows: [Self.listRow("c2")])),
        ]
        let account = account
        route.during = [1: { account.mutate { $0 = "u9" } }]

        let succeeded = await engine.syncSinceLastCheckpoint()

        XCTAssertFalse(succeeded)
        XCTAssertEqual(route.requests.count, 1)
        XCTAssertEqual(engine.lastSyncTimestamp, Self.date(Self.start))
        let list = await listed()
        XCTAssertEqual(list["c1"]?.lastMessagePreview, "Avant l'absence")
    }

    // MARK: - Une page qui manque

    /// Le filigrane ne passe que sur une fenêtre entièrement lue ; ce qui a été lu
    /// est peint, et le signal suivant redemande la même fenêtre.
    func test_syncSinceLastCheckpoint_secondPageLost_keepsTheWatermarkAndWhatWasRead() async {
        await cacheList(["c1", "c2"])
        route.answers = [.page(Self.body(rows: [Self.listRow("c1")], nextCursor: Self.cursor), etag: "\"p1\"")]
        mockAPI.stubError("/conversations", error: URLError(.notConnectedToInternet))

        let succeeded = await engine.syncSinceLastCheckpoint()

        XCTAssertFalse(succeeded)
        XCTAssertEqual(route.requests.count, 2)
        XCTAssertEqual(engine.lastSyncTimestamp, Self.date(Self.start))
        let list = await listed()
        XCTAssertEqual(list["c1"]?.lastMessagePreview, "Le train part à 16 h")
        XCTAssertEqual(list["c2"]?.lastMessagePreview, "Avant l'absence")

        await engine.syncSinceLastCheckpoint()

        XCTAssertEqual(route.sent("since"), [Self.start, Self.start, Self.start])
        XCTAssertEqual(route.sent("cursor"), [nil, Self.cursor, nil])
        XCTAssertEqual(route.validators, [nil, nil, nil])
        XCTAssertEqual(mockService.listCallCount, 0, "une panne ne relit pas toute la liste")
    }

    /// Même repli que pour la première page, et qu'Android : la route historique
    /// rejoue la fenêtre, donc une page qui échoue toujours ne fige pas la liste.
    func test_syncSinceLastCheckpoint_secondPageRefused_rereadsTheWindowByTheHistoricalRoute() async {
        await cacheList(["c1", "c2"])
        route.answers = [
            .page(Self.body(rows: [Self.listRow("c1")], nextCursor: Self.cursor)),
            .refusal(status: 400),
        ]
        mockAPI.stubWire("/conversations", json: """
        { "success": true, "data": [\(Self.listRow("c1")), \(Self.listRow("c2"))],
          "pagination": { "total": 2, "hasMore": false, "limit": 100, "offset": 0 } }
        """)

        let succeeded = await engine.syncSinceLastCheckpoint()

        XCTAssertTrue(succeeded)
        XCTAssertEqual(mockAPI.requestCount, 1)
        XCTAssertEqual(mockAPI.lastRequest?.queryItems?.first { $0.name == "updatedSince" }?.value, Self.start)
        let list = await listed()
        XCTAssertEqual(list["c2"]?.lastMessagePreview, "Le train part à 16 h")
    }

    // MARK: - La relecture complète reste le filet

    /// La relecture complète se perd ici en route : le filigrane n'a donc pas bougé,
    /// et la fenêtre reste à relire.
    func test_syncSinceLastCheckpoint_gapOnALaterPage_rereadsTheWholeListAndKeepsTheWatermark() async {
        await cacheList(["c1", "c2"])
        route.answers = [
            .page(Self.body(rows: [Self.listRow("c1")], nextCursor: Self.cursor)),
            .page(Self.body(row: nil, hasGap: true)),
            .page(Self.body(rows: [Self.leanRow("c1")], row: nil, nextCursor: Self.cursor)),
        ]

        await engine.syncSinceLastCheckpoint()

        XCTAssertEqual(route.sent("since"), [Self.start, Self.start, Self.epoch, Self.epoch])
        XCTAssertEqual(engine.lastSyncTimestamp, Self.date(Self.start))
    }

    /// La borne d'Android : 20 pages, puis la relecture complète.
    func test_syncSinceLastCheckpoint_moreThanTwentyPages_rereadsTheWholeList() async {
        await cacheList(["c1"])
        route.answers = (1...20).map { .page(Self.body(rows: [Self.listRow("c1")], nextCursor: "ancre-\($0)")) }
            + [.page(Self.body(rows: [Self.leanRow("c1")], row: nil))]

        await engine.syncSinceLastCheckpoint()

        XCTAssertEqual(route.sent("since"), Array(repeating: Self.start, count: 20) + [Self.epoch])
    }

    /// La passerelle garde `truncated` et la même ancre tant qu'une conversation
    /// lui reste illisible : la suivre rejouerait la même page.
    func test_syncSinceLastCheckpoint_cursorThatDoesNotMove_rereadsTheWholeList() async {
        await cacheList(["c1"])
        route.answers = [
            .page(Self.body(rows: [Self.listRow("c1")], nextCursor: Self.cursor)),
            .page(Self.body(nextCursor: Self.cursor)),
            .page(Self.body(rows: [Self.leanRow("c1")], row: nil)),
        ]

        await engine.syncSinceLastCheckpoint()

        XCTAssertEqual(route.sent("since"), [Self.start, Self.start, Self.epoch])
    }

    /// Une passerelle antérieure à #26660 ignore `conversationRow` et sert des
    /// lignes maigres sans le mot `row` : sa page coupée relit la liste, comme avant.
    func test_syncSinceLastCheckpoint_olderGatewayCutPage_rereadsTheWholeList() async {
        await cacheList(["c1", "c2"])
        route.answers = [
            .page(Self.body(rows: [Self.leanRow("c1")], row: nil, nextCursor: Self.cursor)),
            .page(Self.body(rows: [Self.leanRow("c1"), Self.leanRow("c2")], row: nil)),
        ]

        let succeeded = await engine.syncSinceLastCheckpoint()

        XCTAssertTrue(succeeded)
        XCTAssertEqual(route.sent("since"), [Self.start, Self.epoch])
        XCTAssertEqual(route.sent("cursor"), [nil, nil])
        XCTAssertEqual(mockAPI.requestCount, 0)
    }
}
