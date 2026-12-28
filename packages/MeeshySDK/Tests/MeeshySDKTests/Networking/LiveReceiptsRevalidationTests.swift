import GRDB
import XCTest
@testable import MeeshySDK

/// #26651 — la fenêtre d'un fil dont seuls les accusés ont bougé, de la requête à la base : le vrai `MessageService`, le vrai
/// client, le vrai décodeur, devant une passerelle qui valide comme `messages-window-validator.ts`.
final class LiveReceiptsRevalidationTests: XCTestCase {

    private let threadId = "000000000000000000000071"
    private let me = "000000000000000000000011"

    /// Un jeton encore valable : sur un jeton échu, le client demande d'abord un renouvellement qu'aucune session n'ouvre ici.
    private static let liveToken: String = {
        let claims = #"{"userId":"000000000000000000000011","exp":4102444800}"#
        return "e30.\(Data(claims.utf8).base64EncodedString()).signature"
    }()

    override func setUp() {
        super.setUp()
        WindowGateway.reset()
    }

    private typealias SUT = (service: MessageService, receipts: LiveReceiptsContinuity, api: APIClient)

    private func makeSUT() -> SUT {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.protocolClasses = [WindowGateway.self]
        configuration.urlCache = HeldResponses(memoryCapacity: 0, diskCapacity: 0)
        let session = URLSession(configuration: configuration)
        addTeardownBlock { session.invalidateAndCancel() }
        let api = APIClient(urlSession: session, replayPause: { _ in })
        api.authToken = Self.liveToken
        let receipts = LiveReceiptsContinuity()
        receipts.connected()
        return (MessageService(api: api), receipts, api)
    }

    private func openThread(_ sut: SUT) async throws -> MessagesAPIResponse {
        try await sut.receipts.window(of: threadId) { try await latestWindow(sut) }
    }

    private func latestWindow(_ sut: SUT) async throws -> MessagesAPIResponse {
        try await sut.service.list(
            conversationId: threadId, offset: 0, limit: 30,
            includeReplies: true, includeTranslations: true, languages: ["fr"]
        )
    }

    /// Un pair acquitte le fil, la socket le dit.
    private func peerAcknowledges(_ sut: SUT) {
        sut.receipts.heard(in: threadId, fromMe: false)
    }

    private func makeStore(
        _ receipts: LiveReceiptsContinuity = LiveReceiptsContinuity()
    ) throws -> (base: MessagePersistenceActor, queue: DatabaseQueue) {
        let queue = try DatabaseQueue()
        try MessageDatabaseMigrations.runAll(on: queue)
        return (MessagePersistenceActor(dbWriter: queue, currentUserId: me, liveReceipts: receipts), queue)
    }

    private func heldRow(in queue: DatabaseQueue) async throws -> MessageRecord? {
        try await queue.read { db in try MessageRecord.fetchOne(db) }
    }

    /// L'accusé du pair, tel que la socket l'écrit dans la base.
    private func countRead(in store: MessagePersistenceActor) async throws -> Bool {
        try await store.applyReadStatusSummarySync(
            conversationId: threadId,
            summary: ReadStatusSummary(totalMembers: 1, deliveredCount: 1, readCount: 1, messageId: "00000000000000000000a001"),
            currentUserId: me
        )
    }

    private func serve(content: String = "On se retrouve à la gare", delivered: Int, read: Int) {
        WindowGateway.messages = [[
            "id": "00000000000000000000a001", "conversationId": threadId, "senderId": me,
            "content": content, "originalLanguage": "fr", "messageType": "text", "messageSource": "user",
            "isEdited": false, "createdAt": "2026-12-28T09:00:00.000Z", "updatedAt": "2026-12-28T09:00:00.000Z",
            "sender": ["id": "000000000000000000000021", "userId": me, "username": "ana", "type": "user"] as [String: Any],
            "deliveredCount": delivered, "readCount": read, "recipientCount": 1,
            "deliveredToAllAt": NSNull(), "readByAllAt": NSNull(),
        ]]
    }

    // MARK: - Socket continue

    func test_list_onlyReceiptsMoved_isA304_whoseReceiptsAreTheLocalOnes() async throws {
        let sut = makeSUT()
        serve(delivered: 0, read: 0)
        _ = try await openThread(sut)
        serve(delivered: 1, read: 0)
        peerAcknowledges(sut)
        _ = try await openThread(sut)

        serve(delivered: 1, read: 1)
        peerAcknowledges(sut)
        let page = try await openThread(sut)

        XCTAssertEqual(WindowGateway.exchanges.map(\.isLive), [false, true, true])
        XCTAssertEqual(WindowGateway.exchanges.map(\.status), [200, 200, 304])
        XCTAssertEqual(WindowGateway.exchanges.last?.bytes, 0)
        XCTAssertEqual(page.data.map(\.content), ["On se retrouve à la gare"])
        XCTAssertEqual(page.data.map(\.receiptsAreLocal), [true])
    }

    /// La coche posée par la socket survit au rejeu de la page d'avant, qui la disait encore non lue.
    func test_list_replayedPage_leavesTheReceiptTheSocketWrote() async throws {
        let sut = makeSUT()
        let store = try makeStore()
        serve(delivered: 1, read: 0)
        try await store.base.upsertFromAPIMessages(try await openThread(sut).data)
        peerAcknowledges(sut)
        try await store.base.upsertFromAPIMessages(try await openThread(sut).data)

        serve(delivered: 1, read: 1)
        peerAcknowledges(sut)
        let counted = try await countRead(in: store.base)
        XCTAssertTrue(counted)
        try await store.base.upsertFromAPIMessages(try await openThread(sut).data)

        XCTAssertEqual(WindowGateway.exchanges.last?.status, 304)
        let row = try await heldRow(in: store.queue)
        XCTAssertEqual(row?.readCount, 1)
        XCTAssertEqual(row?.toMessage(currentUserId: me).deliveryStatus, .read)
    }

    /// Une autre page du même fil — préchargée, ramenée par un push, une recherche — partie avant l'accusé et gravée après :
    /// elle baisse la coche, et un 304 ne la rendrait pas.
    func test_list_anotherPageLowersTheReceipt_theThreadIsReadInFull() async throws {
        let sut = makeSUT()
        let store = try makeStore(sut.receipts)
        serve(delivered: 1, read: 0)
        try await store.base.upsertFromAPIMessages(try await openThread(sut).data)
        peerAcknowledges(sut)
        let late = try await openThread(sut).data
        try await store.base.upsertFromAPIMessages(late)

        serve(delivered: 1, read: 1)
        peerAcknowledges(sut)
        let counted = try await countRead(in: store.base)
        XCTAssertTrue(counted)
        try await store.base.upsertFromAPIMessages(late)
        try await store.base.upsertFromAPIMessages(try await openThread(sut).data)

        XCTAssertEqual(WindowGateway.exchanges.map(\.isLive), [false, true, false])
        let row = try await heldRow(in: store.queue)
        XCTAssertEqual(row?.readCount, 1)
    }

    /// La page rejouée prouve l'arrivée d'un envoi que la base croit encore en vol : la bulle ne reste pas « en cours ».
    func test_list_replayedPage_settlesASendingStillInFlight() async throws {
        let sut = makeSUT()
        let store = try makeStore()
        serve(delivered: 1, read: 0)
        try await store.base.upsertFromAPIMessages(try await openThread(sut).data)
        peerAcknowledges(sut)
        try await store.base.upsertFromAPIMessages(try await openThread(sut).data)
        try await store.queue.write { db in try db.execute(sql: "UPDATE messages SET state = 'sending'") }

        try await store.base.upsertFromAPIMessages(try await openThread(sut).data)

        XCTAssertEqual(WindowGateway.exchanges.last?.status, 304)
        let row = try await heldRow(in: store.queue)
        XCTAssertEqual(row?.state, .delivered)
    }

    /// Rien n'a bougé depuis la lecture entière : la demande reste celle d'avant, que son ETag fort suffit à valider.
    func test_list_noReceiptMoved_isAskedWithoutTheCapability() async throws {
        let sut = makeSUT()
        serve(delivered: 1, read: 0)
        _ = try await openThread(sut)
        _ = try await openThread(sut)

        XCTAssertEqual(WindowGateway.exchanges.map(\.isLive), [false, false])
    }

    /// Le pair lit pendant que la page voyage : écrite après l'accusé, elle décoche la bulle. La lecture suivante part sans la
    /// capacité et recoche ; avec elle, un 304 aurait gardé la fausse coche.
    func test_list_pageOvertakenByAReceipt_isRepairedByTheNextRead() async throws {
        let sut = makeSUT()
        let store = try makeStore()
        serve(delivered: 1, read: 0)
        try await store.base.upsertFromAPIMessages(try await openThread(sut).data)
        sut.receipts.leftForeground()

        _ = try await sut.receipts.window(of: threadId) {
            let page = try await latestWindow(sut)
            peerAcknowledges(sut)
            _ = try await countRead(in: store.base)
            try await store.base.upsertFromAPIMessages(page.data)
            return page
        }
        let overtaken = try await heldRow(in: store.queue)
        XCTAssertEqual(overtaken?.readCount, 0)

        serve(delivered: 1, read: 1)
        try await store.base.upsertFromAPIMessages(try await openThread(sut).data)

        XCTAssertEqual(WindowGateway.exchanges.map(\.isLive), [false, false, false])
        let repaired = try await heldRow(in: store.queue)
        XCTAssertEqual(repaired?.readCount, 1)
    }

    /// Un message modifié rend le corps entier, dont les compteurs sont frais : ils font autorité, à la baisse aussi.
    func test_list_contentMoved_isServedInFull_andItsReceiptsAreAuthoritative() async throws {
        let sut = makeSUT()
        serve(delivered: 1, read: 1)
        _ = try await openThread(sut)
        peerAcknowledges(sut)
        _ = try await openThread(sut)

        serve(content: "Plutôt au café", delivered: 1, read: 0)
        let page = try await openThread(sut)

        XCTAssertEqual(WindowGateway.exchanges.map(\.isLive), [false, true, true])
        XCTAssertEqual(WindowGateway.exchanges.last?.status, 200)
        XCTAssertEqual(page.data.map(\.content), ["Plutôt au café"])
        XCTAssertEqual(page.data.map(\.receiptsAreLocal), [false])
        XCTAssertEqual(page.data.map(\.readCount), [0])
    }

    // MARK: - Continuité rompue

    func test_list_afterACut_readsOnceWithoutTheCapability() async throws {
        let sut = makeSUT()
        serve(delivered: 1, read: 0)
        _ = try await openThread(sut)
        peerAcknowledges(sut)
        _ = try await openThread(sut)

        sut.receipts.interrupted()
        serve(delivered: 1, read: 1)
        _ = try await openThread(sut)
        sut.receipts.connected()
        let page = try await openThread(sut)
        peerAcknowledges(sut)
        _ = try await openThread(sut)

        XCTAssertEqual(WindowGateway.exchanges.map(\.isLive), [false, true, false, false, true])
        XCTAssertEqual(page.data.map(\.readCount), [1], "la relecture entière rattrape l'accusé manqué")
        XCTAssertEqual(page.data.map(\.receiptsAreLocal), [false])
    }

    func test_list_backFromTheBackground_readsOnceWithoutTheCapability() async throws {
        let sut = makeSUT()
        serve(delivered: 1, read: 0)
        _ = try await openThread(sut)
        peerAcknowledges(sut)

        sut.receipts.leftForeground()
        _ = try await openThread(sut)
        peerAcknowledges(sut)
        _ = try await openThread(sut)

        XCTAssertEqual(WindowGateway.exchanges.map(\.isLive), [false, false, true])
    }

    /// Les lectures qui ne savent rien de la continuité, et les autres fenêtres du même fil, restent celles d'avant.
    func test_otherReads_neverAnnounceTheCapability() async throws {
        let sut = makeSUT()
        serve(delivered: 1, read: 0)
        _ = try await openThread(sut)
        peerAcknowledges(sut)

        _ = try await latestWindow(sut)
        _ = try await sut.receipts.window(of: threadId) {
            try await sut.service.listBefore(
                conversationId: threadId, before: "2026-12-28T09:00:00.000Z", limit: 30,
                includeReplies: true, includeTranslations: true, languages: ["fr"]
            )
        }

        XCTAssertEqual(WindowGateway.exchanges.map(\.isLive), [false, false, false])
        XCTAssertEqual(WindowGateway.exchanges.map(\.ifNoneMatch), [nil, nil, nil])
    }

    /// La même demande sous sa propre adresse : la copie de la lecture entière garde son ETag fort.
    func test_list_underTheCapability_asksForTheSameWindow_underItsOwnCacheEntry() async throws {
        let sut = makeSUT()
        serve(delivered: 1, read: 0)
        _ = try await openThread(sut)
        peerAcknowledges(sut)
        _ = try await openThread(sut)

        let urls = WindowGateway.exchanges.map(\.url)
        let items = urls.map { Set(URLComponents(url: $0, resolvingAgainstBaseURL: false)?.queryItems ?? []) }
        XCTAssertEqual(urls.count, 2)
        XCTAssertNotEqual(urls.first, urls.last)
        XCTAssertEqual(items.first, items.last)
        XCTAssertTrue(items.last?.contains(URLQueryItem(name: "languages", value: "fr")) ?? false)
    }

    /// La page gardée suit la purge de la déconnexion : le compte suivant ne la relit pas.
    func test_list_afterClearingTheHTTPCache_holdsNoPageAnymore() async throws {
        let sut = makeSUT()
        serve(delivered: 1, read: 0)
        _ = try await openThread(sut)
        peerAcknowledges(sut)
        _ = try await openThread(sut)

        sut.api.clearHTTPCache()
        _ = try await openThread(sut)

        XCTAssertEqual(WindowGateway.exchanges.map(\.isLive), [false, true, true])
        XCTAssertEqual(WindowGateway.exchanges.map(\.status), [200, 200, 200])
        XCTAssertEqual(WindowGateway.exchanges.map(\.ifNoneMatch), [nil, nil, nil])
    }

    // MARK: - Passerelle plus ancienne

    /// Elle ignore la capacité : ETag fort sur le corps entier. Un accusé rend donc la page entière, comme aujourd'hui.
    func test_list_gatewayIgnoringTheCapability_servesTheWholePage() async throws {
        WindowGateway.age = .ignoresTheCapability
        let sut = makeSUT()
        serve(delivered: 1, read: 0)
        _ = try await openThread(sut)
        peerAcknowledges(sut)
        _ = try await openThread(sut)

        serve(delivered: 1, read: 1)
        let moved = try await openThread(sut)
        let quiet = try await openThread(sut)

        XCTAssertEqual(WindowGateway.exchanges.map(\.status), [200, 200, 200, 304])
        XCTAssertEqual(moved.data.map(\.readCount), [1])
        XCTAssertEqual(quiet.data.map(\.readCount), [1])
        XCTAssertEqual((moved.data + quiet.data).map(\.receiptsAreLocal), [false, false], "un ETag fort confirme aussi les compteurs")
    }

    /// Sans aucun validateur, rien ne se garde et rien ne se revalide.
    func test_list_gatewayWithoutValidator_servesTheWholePageEveryTime() async throws {
        WindowGateway.age = .servesNoValidator
        let sut = makeSUT()
        serve(delivered: 1, read: 0)
        _ = try await openThread(sut)
        peerAcknowledges(sut)
        _ = try await openThread(sut)
        serve(delivered: 1, read: 1)

        let page = try await openThread(sut)

        XCTAssertEqual(WindowGateway.exchanges.map(\.status), [200, 200, 200])
        XCTAssertEqual(WindowGateway.exchanges.map(\.ifNoneMatch), [nil, nil, nil])
        XCTAssertEqual(page.data.map(\.readCount), [1])
        XCTAssertEqual(page.data.map(\.receiptsAreLocal), [false])
    }

    // MARK: - La copie gardée

    private func liveRequest() throws -> URLRequest {
        var request = URLRequest(url: try XCTUnwrap(
            URL(string: "https://gate.example.test/api/v1/conversations/\(threadId)/messages?limit=30&offset=0")
        ))
        request.setValue("live-receipts", forHTTPHeaderField: "X-Meeshy-Capabilities")
        return request
    }

    private func servedPage(for request: URLRequest) throws -> APIClient.Exchange {
        let response = try XCTUnwrap(HTTPURLResponse(
            url: try XCTUnwrap(request.url), statusCode: 200, httpVersion: "HTTP/1.1",
            headerFields: ["Content-Type": "application/json", "Cache-Control": "private, no-cache", "ETag": "W/\"a\""]
        ))
        return APIClient.Exchange(data: Data(#"{"success":true,"data":[]}"#.utf8), response: response, networkMs: 0)
    }

    /// La lecture entière a déjà sa copie sur le disque : celle-ci, seconde copie des mêmes messages, n'y va pas.
    func test_settled_keepsItsOwnCopyInMemoryOnly() throws {
        let cache = HeldResponses(memoryCapacity: 0, diskCapacity: 0)
        let revalidation = try XCTUnwrap(LiveReceiptsRevalidation(try liveRequest(), cache: cache))

        _ = revalidation.settled(try servedPage(for: revalidation.request))

        XCTAssertEqual(cache.cachedResponse(for: revalidation.request)?.storagePolicy, .allowedInMemoryOnly)
    }

    /// Le vrai `URLCache`, qui range en différé : la demande suivante retrouve la page et porte son validateur.
    func test_settled_withTheRealCache_theNextRequestCarriesTheValidator() async throws {
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        addTeardownBlock { try? FileManager.default.removeItem(at: directory) }
        let cache = URLCache(memoryCapacity: 1_024 * 1_024, diskCapacity: 4 * 1_024 * 1_024, directory: directory)
        let request = try liveRequest()
        let first = try XCTUnwrap(LiveReceiptsRevalidation(request, cache: cache))
        XCTAssertNil(first.request.value(forHTTPHeaderField: "If-None-Match"))

        _ = first.settled(try servedPage(for: first.request))

        var validator: String?
        let deadline = Date().addingTimeInterval(5)
        while validator == nil, Date() < deadline {
            validator = LiveReceiptsRevalidation(request, cache: cache)?.request.value(forHTTPHeaderField: "If-None-Match")
            try await Task.sleep(nanoseconds: 20_000_000)
        }
        XCTAssertEqual(validator, "W/\"a\"")
    }
}

// MARK: - La passerelle

/// Le contrat de `services/gateway/src/routes/conversations/messages-window-validator.ts` : sous `live-receipts`, un ETag
/// FAIBLE et salé, calculé sans `LIVE_RECEIPT_FIELDS` ; sans elle, un ETag FORT sur le corps entier.
private final class WindowGateway: URLProtocol {
    enum Age { case current, ignoresTheCapability, servesNoValidator }

    struct Exchange {
        let url: URL
        let isLive: Bool
        let ifNoneMatch: String?
        let status: Int
        let bytes: Int
    }

    nonisolated(unsafe) static var messages: [[String: Any]] = []
    nonisolated(unsafe) static var age = Age.current
    nonisolated(unsafe) static var exchanges: [Exchange] = []

    private static let liveReceiptFields: Set<String> = [
        "deliveredCount", "readCount", "recipientCount", "deliveredToAllAt", "readByAllAt",
    ]

    static func reset() {
        messages = []
        age = .current
        exchanges = []
    }

    private static func body(_ served: [[String: Any]]) -> Data {
        let envelope: [String: Any] = [
            "success": true, "data": served,
            "cursorPagination": ["limit": 30, "hasMore": false, "nextCursor": NSNull()] as [String: Any],
            "meta": ["userLanguage": "fr"],
        ]
        return (try? JSONSerialization.data(withJSONObject: envelope, options: [.sortedKeys])) ?? Data()
    }

    private static func validator(isLive: Bool) -> String? {
        switch age {
        case .servesNoValidator:
            return nil
        case .current where isLive:
            let withoutReceipts = messages.map { $0.filter { !liveReceiptFields.contains($0.key) } }
            return "W/\"live-\(String(decoding: body(withoutReceipts), as: UTF8.self).hashValue)\""
        case .current, .ignoresTheCapability:
            return "\"\(String(decoding: body(messages), as: UTF8.self).hashValue)\""
        }
    }

    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func stopLoading() {}

    override func startLoading() {
        guard let url = request.url else { return }
        let announced = (request.value(forHTTPHeaderField: "X-Meeshy-Capabilities") ?? "").split(separator: ",")
        let isLive = announced.contains("live-receipts")
        let ifNoneMatch = request.value(forHTTPHeaderField: "If-None-Match")
        let etag = Self.validator(isLive: isLive)
        let isUnchanged = etag != nil && etag == ifNoneMatch
        let body = isUnchanged ? Data() : Self.body(Self.messages)
        Self.exchanges.append(Exchange(
            url: url, isLive: isLive, ifNoneMatch: ifNoneMatch, status: isUnchanged ? 304 : 200, bytes: body.count
        ))
        var headers = ["Content-Type": "application/json", "Cache-Control": "private, no-cache"]
        headers["ETag"] = etag
        guard let response = HTTPURLResponse(
            url: url, statusCode: isUnchanged ? 304 : 200, httpVersion: "HTTP/1.1", headerFields: headers
        ) else { return }
        client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: body)
        client?.urlProtocolDidFinishLoading(self)
    }
}

/// Un cache HTTP qui rend à l'instant ce qu'on vient d'y ranger : l'écriture différée de `URLCache` n'est pas ce qui se juge ici.
private final class HeldResponses: URLCache, @unchecked Sendable {
    private let held = Locked<[URL: CachedURLResponse]>(uncheckedState: [:])

    override func cachedResponse(for request: URLRequest) -> CachedURLResponse? {
        guard let url = request.url else { return nil }
        return held.mutateUnchecked { $0[url] }
    }

    override func storeCachedResponse(_ cachedResponse: CachedURLResponse, for request: URLRequest) {
        guard let url = request.url else { return }
        held.mutateUnchecked { $0[url] = cachedResponse }
    }

    override func removeAllCachedResponses() {
        held.mutateUnchecked { $0 = [:] }
    }
}
