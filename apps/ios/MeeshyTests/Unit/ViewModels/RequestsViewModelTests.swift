import XCTest
import Combine
@testable import Meeshy
import MeeshySDK

@MainActor
final class RequestsViewModelTests: XCTestCase {

    // MARK: - Lifecycle

    /// FriendshipCache is the singleton our SUT mutates — reset between
    /// tests so an accepted friend from case N+1 doesn't see a residual
    /// "friend" status from case N. Same applies to the cache-coordinator
    /// store the SUT reads on load.
    override func setUp() async throws {
        try await super.setUp()
        FriendshipCache.shared.clear()
        await CacheCoordinator.shared.friendRequests.invalidate(for: "requests:received")
        await CacheCoordinator.shared.friendRequests.invalidate(for: "requests:sent")
    }

    override func tearDown() async throws {
        FriendshipCache.shared.clear()
        await CacheCoordinator.shared.friendRequests.invalidate(for: "requests:received")
        await CacheCoordinator.shared.friendRequests.invalidate(for: "requests:sent")
        try await super.tearDown()
    }

    // MARK: - Factory

    private func makeSUT(
        friendService: MockFriendService = MockFriendService(),
        viewerId: String? = "me"
    ) -> (sut: RequestsViewModel, friendService: MockFriendService) {
        // Inject a mock outbox so accept/reject never touch the real
        // OfflineQueue.shared actor (which would throw `poolNotConfigured` in
        // the unit environment). Tests that assert on the queue use
        // `makeSUTWithQueue` below.
        let sut = RequestsViewModel(friendService: friendService, offlineQueue: MockOfflineQueue(), viewerId: { viewerId })
        return (sut, friendService)
    }

    private func makeSUTWithQueue(
        friendService: MockFriendService = MockFriendService(),
        offlineQueue: MockOfflineQueue = MockOfflineQueue()
    ) -> (sut: RequestsViewModel, friendService: MockFriendService, offlineQueue: MockOfflineQueue) {
        let sut = RequestsViewModel(friendService: friendService, offlineQueue: offlineQueue)
        return (sut, friendService, offlineQueue)
    }

    // MARK: - accept

    /// Core bug fix: accepting a request from the Requests tab must flip
    /// FriendshipCache so the Discover screen and Contacts list see the
    /// new contact without a manual refetch.
    func test_accept_flipsFriendshipCacheToFriendImmediately() async {
        let (sut, _) = makeSUT()
        let request = FriendRequestFixture.make(
            id: "req-1",
            senderId: "alice",
            receiverId: "me"
        )
        sut.receivedRequests = [request]

        await sut.accept(requestId: "req-1")

        XCTAssertTrue(
            FriendshipCache.shared.isFriend("alice"),
            "Accepting must update FriendshipCache so Discover/Contacts can react"
        )
        XCTAssertTrue(
            sut.receivedRequests.isEmpty,
            "The accepted request must disappear from the received list"
        )
    }

    func test_accept_unknownRequestId_doesNotMutateCache() async {
        let (sut, _) = makeSUT()
        sut.receivedRequests = []

        await sut.accept(requestId: "ghost")

        XCTAssertEqual(FriendshipCache.shared.friendCount, 0)
    }

    // MARK: - reject

    func test_reject_flipsCacheRemovingPendingReceived() async {
        let (sut, _) = makeSUT()
        let request = FriendRequestFixture.make(
            id: "req-2",
            senderId: "bob",
            receiverId: "me"
        )
        FriendshipCache.shared.didReceiveRequest(from: "bob", requestId: "req-2")
        sut.receivedRequests = [request]

        await sut.reject(requestId: "req-2")

        XCTAssertEqual(
            FriendshipCache.shared.status(for: "bob"),
            .none,
            "Rejecting must drop the pendingReceived entry from the cache"
        )
    }

    // MARK: - cancel

    /// Cancelling a sent request goes through FriendService directly (not
    /// the offline queue) — the cache must reflect that too so Discover
    /// flips from "Pending" back to "Add".
    func test_cancel_success_flipsCacheToNone() async {
        let (sut, friendService) = makeSUT()
        let request = FriendRequestFixture.make(
            id: "req-3",
            senderId: "me",
            receiverId: "carol"
        )
        FriendshipCache.shared.didSendRequest(to: "carol", requestId: "req-3")
        sut.sentRequests = [request]
        friendService.deleteResult = .success(())

        await sut.cancel(requestId: "req-3")

        XCTAssertEqual(FriendshipCache.shared.status(for: "carol"), .none)
        XCTAssertTrue(sut.sentRequests.isEmpty)
        XCTAssertEqual(friendService.deleteCallCount, 1)
    }

    /// If the network cancel fails the optimistic mutation must roll back
    /// in both the local list and the friendship cache — otherwise the UI
    /// would lie ("not pending") while the server still has a pending
    /// request.
    func test_cancel_failure_rollsBackCacheAndList() async {
        let (sut, friendService) = makeSUT()
        let request = FriendRequestFixture.make(
            id: "req-4",
            senderId: "me",
            receiverId: "dave"
        )
        FriendshipCache.shared.didSendRequest(to: "dave", requestId: "req-4")
        sut.sentRequests = [request]
        friendService.deleteResult = .failure(NSError(domain: "test", code: 1))

        await sut.cancel(requestId: "req-4")

        XCTAssertEqual(
            FriendshipCache.shared.status(for: "dave"),
            .pendingSent(requestId: "req-4"),
            "Cache must rollback to pendingSent on network failure"
        )
        XCTAssertEqual(sut.sentRequests.count, 1, "Sent list must rollback too")
    }

    // MARK: - SQLite Persistence

    /// Acceptance must propagate to the GRDB `friends_list` cache so the
    /// Contacts tab sees the new contact on its next cold load — even if
    /// the ContactsListViewModel was never alive during the accept.
    func test_accept_persistsNewFriendToGRDBCache() async {
        let (sut, _) = makeSUT()
        let request = FriendRequestFixture.make(
            id: "req-persist",
            senderId: "eve",
            receiverId: "me",
            senderUsername: "eve"
        )
        sut.receivedRequests = [request]

        await sut.accept(requestId: "req-persist")
        // Give the persist Task time to land in GRDB.
        for _ in 0..<10 { await Task.yield() }
        try? await Task.sleep(nanoseconds: 50_000_000)

        let cached = await CacheCoordinator.shared.friends.load(for: FriendshipCache.PersistenceKeys.friendsList)
        let ids = (cached.snapshot() ?? []).map(\.id)
        XCTAssertTrue(
            ids.contains("eve"),
            "Accepted sender must be merged into the friends_list GRDB cache so it survives an app relaunch"
        )
    }

    /// Le nouvel ami rejoint le cache à SA place (#22109), pas en queue : la liste relue au lancement
    /// suivant a le même ordre que celle que le réseau rendra.
    func test_accept_persistsTheNewFriendInPeopleOrder() async {
        let (sut, _) = makeSUT()
        let key = FriendshipCache.PersistenceKeys.friendsList
        try? await CacheCoordinator.shared.friends.save(
            [FriendRequestUser(id: "zoe", username: "zoe"), FriendRequestUser(id: "bob", username: "bob")], for: key
        )
        sut.receivedRequests = [FriendRequestFixture.make(id: "req-order", senderId: "alice", receiverId: "me", senderUsername: "alice")]

        await sut.accept(requestId: "req-order")
        for _ in 0..<10 { await Task.yield() }
        try? await Task.sleep(nanoseconds: 50_000_000)

        let cached = await CacheCoordinator.shared.friends.load(for: key)
        XCTAssertEqual((cached.snapshot() ?? []).map(\.id), ["alice", "bob", "zoe"])
        await CacheCoordinator.shared.friends.invalidate(for: key)
    }

    /// Acceptance must also invalidate the persistent received-requests
    /// cache so the next `loadReceived()` from any consumer round-trips
    /// the gateway instead of serving the accepted request from a still-
    /// fresh GRDB entry.
    func test_accept_invalidatesReceivedRequestsCache() async {
        // Prime the received-requests cache so it's `.fresh` at start.
        let stale = FriendRequestFixture.make(id: "req-stale", senderId: "frank", receiverId: "me")
        try? await CacheCoordinator.shared.friendRequests.save(
            [stale],
            for: FriendshipCache.PersistenceKeys.receivedRequests
        )

        let (sut, _) = makeSUT()
        sut.receivedRequests = [stale]

        await sut.accept(requestId: "req-stale")
        for _ in 0..<5 { await Task.yield() }
        try? await Task.sleep(nanoseconds: 30_000_000)

        let cached = await CacheCoordinator.shared.friendRequests.load(
            for: FriendshipCache.PersistenceKeys.receivedRequests
        )
        switch cached {
        case .expired, .empty:
            break  // expected — the cache was invalidated
        case .fresh, .stale:
            XCTFail("Received-requests cache must be invalidated after accept so next load round-trips the gateway")
        }
    }

    // MARK: - Load Received

    func test_loadReceived_success_populatesList() async {
        let (sut, mock) = makeSUT()
        let request = FriendRequestFixture.make(id: "r1", senderId: "s1", status: "pending")
        mock.receivedRequestsResult = .success(FriendRequestFixture.makePaginated(requests: [request]))

        await sut.loadReceived()

        XCTAssertEqual(sut.receivedRequests.count, 1)
        XCTAssertEqual(sut.receivedRequests.first?.id, "r1")
        XCTAssertEqual(mock.receivedRequestsCallCount, 1)
        XCTAssertEqual(sut.loadState, .loaded)
    }

    func test_loadReceived_failure_setsError() async {
        let (sut, mock) = makeSUT()
        mock.receivedRequestsResult = .failure(NSError(domain: "test", code: 500))

        await sut.loadReceived()

        XCTAssertTrue(sut.receivedRequests.isEmpty)
        if case .error = sut.loadState {} else {
            XCTFail("Expected error state")
        }
    }

    // MARK: - Load Sent

    func test_loadSent_filtersPendingOnly() async {
        let (sut, mock) = makeSUT()
        let pending = FriendRequestFixture.make(id: "s1", status: "pending")
        let accepted = FriendRequestFixture.make(id: "s2", status: "accepted")
        mock.sentRequestsResult = .success(FriendRequestFixture.makePaginated(requests: [pending, accepted]))

        await sut.loadSent()

        XCTAssertEqual(sut.sentRequests.count, 1)
        XCTAssertEqual(sut.sentRequests.first?.id, "s1")
    }

    // MARK: - Accept

    func test_accept_optimisticallyRemovesRow() async {
        let (sut, _, queue) = makeSUTWithQueue()
        let request = FriendRequestFixture.make(id: "r1", senderId: "s1", status: "pending")
        sut.receivedRequests = [request]

        await sut.accept(requestId: "r1")

        // New contract (Wave 1 Phase B): accept removes the row optimistically
        // and enqueues a `.respondFriendRequest(.accept)` outbox mutation — it no
        // longer calls FriendService.respond directly.
        XCTAssertTrue(sut.receivedRequests.isEmpty)
        XCTAssertEqual(queue.enqueueCalls.count, 1)
        let payload = queue.lastPayload as? RespondFriendRequestPayload
        XCTAssertEqual(payload?.friendRequestId, "r1")
        XCTAssertEqual(payload?.action, .accept)
    }

    func test_accept_failure_rollsBack() async {
        // A synchronous enqueue failure (e.g. queue not configured / disk full)
        // must restore the optimistically-removed row via the catch path.
        let queue = MockOfflineQueue()
        queue.enqueueResult = .failure(NSError(domain: "test", code: 500))
        let (sut, _, _) = makeSUTWithQueue(offlineQueue: queue)
        let request = FriendRequestFixture.make(id: "r1", senderId: "s1", status: "pending")
        sut.receivedRequests = [request]

        await sut.accept(requestId: "r1")

        XCTAssertEqual(sut.receivedRequests.count, 1)
        XCTAssertEqual(sut.receivedRequests.first?.id, "r1")
    }

    // MARK: - Reject

    func test_reject_optimisticallyRemovesRow() async {
        let (sut, _, queue) = makeSUTWithQueue()
        let request = FriendRequestFixture.make(id: "r1", senderId: "s1", status: "pending")
        sut.receivedRequests = [request]

        await sut.reject(requestId: "r1")

        XCTAssertTrue(sut.receivedRequests.isEmpty)
        XCTAssertEqual(queue.enqueueCalls.count, 1)
        let payload = queue.lastPayload as? RespondFriendRequestPayload
        XCTAssertEqual(payload?.friendRequestId, "r1")
        XCTAssertEqual(payload?.action, .reject)
    }

    // MARK: - Cancel

    func test_cancel_removesFromSentList() async {
        let (sut, mock) = makeSUT()
        let request = FriendRequestFixture.make(id: "s1", status: "pending")
        sut.sentRequests = [request]

        await sut.cancel(requestId: "s1")

        XCTAssertTrue(sut.sentRequests.isEmpty)
        XCTAssertEqual(mock.deleteCallCount, 1)
    }

    func test_cancel_failure_rollsBack() async {
        let (sut, mock) = makeSUT()
        let request = FriendRequestFixture.make(id: "s1", status: "pending")
        mock.deleteResult = .failure(NSError(domain: "test", code: 500))
        sut.sentRequests = [request]

        await sut.cancel(requestId: "s1")

        XCTAssertEqual(sut.sentRequests.count, 1)
    }

    // MARK: - Outcome Observer Rollback (Phase 4 Task 4.9)
    //
    // `accept` / `reject` subscribe to `OfflineQueue.outcomeStream(for: cmid)`
    // and roll back `receivedRequests` if the OutboxFlusher escalates the
    // row to `.exhausted`. The cmid is generated internally so we assert the
    // contract on the primitive: outcome-stream + publishOutcome must
    // round-trip the terminal event exactly once.

    /// `OfflineQueue.shared` est partagé par toute la suite : un identifiant FIXE pouvait croiser l'issue mémorisée
    /// d'un autre passage, et un `for await` sans borne attendait à vie — la tranche CI dépassait ses 3 minutes au
    /// lieu d'échouer. Identifiant unique, attente bornée.
    func test_acceptReject_outcomeStream_exhaustedFires_rollbackContract() async {
        let cmid = "requests-rollback-\(UUID().uuidString)"
        let stream = await OfflineQueue.shared.outcomeStream(for: cmid)
        await OfflineQueue.shared.publishOutcome(.exhausted(cmid: cmid))

        let collected = await withTaskGroup(of: [OutboxOutcome]?.self) { group -> [OutboxOutcome]? in
            group.addTask {
                var events: [OutboxOutcome] = []
                for await event in stream { events.append(event) }
                return events
            }
            group.addTask {
                try? await Task.sleep(nanoseconds: 5_000_000_000)
                return nil
            }
            let first = await group.next() ?? nil
            group.cancelAll()
            return first
        }

        XCTAssertNotNil(collected, "le flux d'issue doit se terminer après l'issue terminale — jamais attendre à vie")
        XCTAssertEqual(collected, [.exhausted(cmid: cmid)])
    }

    /// Accepter A puis B ; la file refuse A plus tard. L'instantané pris avant
    /// A ramenait B — déjà acceptée — à côté de A.
    func test_accept_lateExhaustedOutcome_restoresOnlyThatRequest() async throws {
        let (sut, _, queue) = makeSUTWithQueue()
        sut.receivedRequests = ["A", "B", "C"].map { FriendRequestFixture.make(id: $0, status: "pending") }

        await sut.accept(requestId: "A")
        let cmidA = try XCTUnwrap((queue.lastPayload as? RespondFriendRequestPayload)?.clientMutationId)
        await sut.accept(requestId: "B")
        try await waitForCondition(timeout: 2) { queue.outcomeContinuations[cmidA] != nil }

        queue.emitOutcome(.exhausted(cmid: cmidA), for: cmidA)
        try await waitForCondition(timeout: 2) { sut.receivedRequests.contains { $0.id == "A" } }

        XCTAssertEqual(sut.receivedRequests.map(\.id), ["A", "C"])
    }

    // MARK: - Pagination

    func test_loadMoreReceived_appendsResults() async {
        let (sut, mock, _) = makeSUTWithQueue()
        let first = FriendRequestFixture.make(id: "r1", status: "pending")
        let second = FriendRequestFixture.make(id: "r2", status: "pending")
        // `loadMoreReceived` only fires when the previous page filled
        // (`receivedHasMore`). Seed that state directly instead of via
        // `loadReceived`, which is cache-first through CacheCoordinator.shared
        // and derives `hasMore` from page-fill (a 1-item first page would set
        // hasMore=false and short-circuit loadMore).
        sut.receivedRequests = [first]
        sut.receivedHasMore = true

        mock.receivedRequestsResult = .success(FriendRequestFixture.makePaginated(requests: [second], hasMore: false))
        await sut.loadMoreReceived()

        XCTAssertEqual(sut.receivedRequests.map(\.id), ["r1", "r2"])
        XCTAssertFalse(sut.receivedHasMore, "hasMore must reflect the last page's pagination flag")
    }

    // MARK: - Pagination atteinte par le bas de la liste (#8026)

    private func pendingRequests(_ prefix: String, count: Int, from start: Int = 0) -> [FriendRequest] {
        (start..<(start + count)).map { FriendRequestFixture.make(id: "\(prefix)-\($0)", status: "pending") }
    }

    func test_received_31RequestsServedInTwoPages_make31Rows() async {
        let (sut, mock) = makeSUT()
        mock.receivedRequestsResult = .success(FriendRequestFixture.makePaginated(
            requests: pendingRequests("r", count: 30), total: 31, hasMore: true))
        await sut.loadReceived()
        XCTAssertEqual(sut.receivedRequests.count, 30)

        mock.receivedRequestsResult = .success(FriendRequestFixture.makePaginated(
            requests: pendingRequests("r", count: 1, from: 30), total: 31, hasMore: false, offset: 30))
        await sut.receivedRowAppeared(id: "r-29")

        XCTAssertEqual(sut.receivedRequests.count, 31, "le bas de la liste charge la page suivante")
        XCTAssertEqual(mock.lastReceivedOffset, 30)
        XCTAssertEqual(Set(sut.receivedRequests.map(\.id)).count, 31, "aucun doublon")

        await sut.receivedRowAppeared(id: "r-30")
        XCTAssertEqual(mock.receivedRequestsCallCount, 2, "le serveur n'en rend plus : on s'arrête")
    }

    func test_received_aRowThatIsNotTheLast_loadsNothing() async {
        let (sut, mock) = makeSUT()
        mock.receivedRequestsResult = .success(FriendRequestFixture.makePaginated(
            requests: pendingRequests("r", count: 30), total: 31, hasMore: true))
        await sut.loadReceived()

        await sut.receivedRowAppeared(id: "r-12")

        XCTAssertEqual(mock.receivedRequestsCallCount, 1)
    }

    func test_received_aPageRepeatingShownRequests_addsNoDuplicate() async {
        let (sut, mock) = makeSUT()
        mock.receivedRequestsResult = .success(FriendRequestFixture.makePaginated(
            requests: pendingRequests("r", count: 30), total: 31, hasMore: true))
        await sut.loadReceived()

        mock.receivedRequestsResult = .success(FriendRequestFixture.makePaginated(
            requests: pendingRequests("r", count: 2, from: 29), total: 31, hasMore: false, offset: 30))
        await sut.receivedRowAppeared(id: "r-29")

        XCTAssertEqual(sut.receivedRequests.map(\.id).suffix(2), ["r-29", "r-30"])
        XCTAssertEqual(sut.receivedRequests.count, 31)
    }

    func test_sent_31RequestsServedInTwoPages_make31Rows() async {
        let (sut, mock) = makeSUT()
        mock.sentRequestsResult = .success(FriendRequestFixture.makePaginated(
            requests: pendingRequests("s", count: 30), total: 31, hasMore: true))
        await sut.loadSent()
        XCTAssertEqual(sut.sentRequests.count, 30)

        mock.sentRequestsResult = .success(FriendRequestFixture.makePaginated(
            requests: pendingRequests("s", count: 1, from: 30), total: 31, hasMore: false, offset: 30))
        await sut.sentRowAppeared(id: "s-29")

        XCTAssertEqual(sut.sentRequests.count, 31, "le bas de la liste charge la page suivante")
        XCTAssertEqual(mock.lastSentOffset, 30)

        await sut.sentRowAppeared(id: "s-30")
        XCTAssertEqual(mock.sentRequestsCallCount, 2, "le serveur n'en rend plus : on s'arrête")
    }

    /// La route des demandes ENVOYÉES rend tous les statuts, et la liste ne
    /// garde que celles en attente : la page suivante se demande au rang
    /// SERVEUR (30), jamais au nombre de lignes affichées.
    func test_sent_nextPageOffsetCountsServedRequests_notShownOnes() async {
        let (sut, mock) = makeSUT()
        let firstPage = pendingRequests("s", count: 28)
            + [FriendRequestFixture.make(id: "acc-1", status: "accepted"),
               FriendRequestFixture.make(id: "acc-2", status: "accepted")]
        mock.sentRequestsResult = .success(FriendRequestFixture.makePaginated(
            requests: firstPage, total: 31, hasMore: true))
        await sut.loadSent()
        XCTAssertEqual(sut.sentRequests.count, 28)

        mock.sentRequestsResult = .success(FriendRequestFixture.makePaginated(
            requests: pendingRequests("s", count: 1, from: 28), total: 31, hasMore: false, offset: 30))
        await sut.sentRowAppeared(id: "s-27")

        XCTAssertEqual(mock.lastSentOffset, 30)
        XCTAssertEqual(sut.sentRequests.count, 29)
    }

    // MARK: - Cache-First Behavior

    /// Fresh cache for the received list short-circuits the network call.
    /// "No spinner when cache has data" from the architecture bible.
    func test_loadReceived_withCachedFreshData_skipsNetworkAndAppliesCache() async {
        let cached = [FriendRequestFixture.make(id: "cached-1", status: "pending")]
        try? await CacheCoordinator.shared.friendRequests.save(cached, for: "requests:received")

        let (sut, mock) = makeSUT()
        mock.receivedRequestsResult = .success(FriendRequestFixture.makePaginated(requests: [
            FriendRequestFixture.make(id: "fresh-1", status: "pending")
        ]))

        await sut.loadReceived()

        XCTAssertEqual(sut.receivedRequests.map(\.id), ["cached-1"])
        XCTAssertEqual(mock.receivedRequestsCallCount, 0, "Fresh cache must skip network")
        XCTAssertEqual(sut.loadState, .cachedFresh)
    }

    /// Cold start: empty cache triggers a network fetch and persists the
    /// result to cache for the next visit.
    func test_loadReceived_withEmptyCache_callsNetworkAndPersistsToCache() async {
        let request = FriendRequestFixture.make(id: "r1", status: "pending")

        let (sut, mock) = makeSUT()
        mock.receivedRequestsResult = .success(FriendRequestFixture.makePaginated(requests: [request]))

        await sut.loadReceived()

        XCTAssertEqual(sut.receivedRequests.map(\.id), ["r1"])
        XCTAssertEqual(mock.receivedRequestsCallCount, 1)

        let cacheValue = await CacheCoordinator.shared.friendRequests.load(for: "requests:received").snapshot()
        XCTAssertEqual(cacheValue?.map(\.id), ["r1"])
    }

    /// cache-04 — offline au-delà du TTL : la dernière donnée persistée est
    /// peinte au lieu d'un écran vide (récupération .expired du
    /// CacheFirstLoader, verrou d'intégration bout-en-bout).
    func test_loadReceived_expiredCacheAndNetworkFailure_paintsPersistedRequests() async throws {
        let (sut, mock) = makeSUT()
        let request = FriendRequestFixture.make(id: "req-expired", status: "pending")
        try await CacheCoordinator.shared.friendRequests.save([request], for: "requests:received")
        await CacheCoordinator.shared.friendRequests.debugRewindFetchTimestamp(by: 25 * 3600, for: "requests:received")
        mock.receivedRequestsResult = .failure(MeeshyError.network(.noConnection))

        await sut.loadReceived()

        XCTAssertEqual(sut.receivedRequests.map(\.id), ["req-expired"],
                       "après TTL + réseau KO, la donnée disque doit être servie — jamais un écran vide")
    }

    /// `loadSent` follows the same cache-first pipeline; pending-only filter
    /// is applied at the network layer so the cache only ever stores pending
    /// items.
    func test_loadSent_withCachedFreshData_skipsNetworkAndAppliesCache() async {
        let cached = [FriendRequestFixture.make(id: "sent-cached", status: "pending")]
        try? await CacheCoordinator.shared.friendRequests.save(cached, for: "requests:sent")

        let (sut, mock) = makeSUT()
        mock.sentRequestsResult = .success(FriendRequestFixture.makePaginated(requests: [
            FriendRequestFixture.make(id: "sent-fresh", status: "pending")
        ]))

        await sut.loadSent()

        XCTAssertEqual(sut.sentRequests.map(\.id), ["sent-cached"])
        XCTAssertEqual(mock.sentRequestsCallCount, 0)
    }

    // MARK: - Ouvrir l'écran lit les deux sens en une fois (#26653)

    private func received(_ id: String) -> FriendRequest {
        FriendRequestFixture.make(id: id, senderId: "from-\(id)", receiverId: "me")
    }

    private func sent(_ id: String) -> FriendRequest {
        FriendRequestFixture.make(id: id, senderId: "me", receiverId: "to-\(id)")
    }

    /// Ce que chaque route par sens sert à part : le repli se reconnaît à ces deux lignes.
    private func serveEachDirectionApart(_ mock: MockFriendService) {
        mock.receivedRequestsResult = .success(FriendRequestFixture.makePaginated(requests: [received("apart-in")]))
        mock.sentRequestsResult = .success(FriendRequestFixture.makePaginated(requests: [sent("apart-out")]))
    }

    private func keepInCache(received: [FriendRequest]? = nil, sent: [FriendRequest]? = nil, age: TimeInterval) async throws {
        let store = await CacheCoordinator.shared.friendRequests
        for (key, requests) in [("requests:received", received), ("requests:sent", sent)] {
            guard let requests else { continue }
            try await store.save(requests, for: key)
            await store.debugRewindFetchTimestamp(by: age, for: key)
        }
    }

    func test_load_emptyCaches_fillsBothTabsFromOneSharedRead() async {
        let (sut, mock) = makeSUT()
        serveEachDirectionApart(mock)
        mock.allFriendRequestsResult = .success(FriendRequestFixture.makePaginated(
            requests: [received("in-1"), sent("out-1"), received("in-2")], limit: 100))

        await sut.load()

        XCTAssertEqual(sut.receivedRequests.map(\.id), ["in-1", "in-2"])
        XCTAssertEqual(sut.sentRequests.map(\.id), ["out-1"])
        XCTAssertEqual(sut.loadState, .loaded)
        XCTAssertEqual(mock.allFriendRequestsCallCount, 1, "ouvrir l'écran fait UNE lecture")
        XCTAssertEqual(mock.lastAllFriendRequestsStatus, "pending")
        XCTAssertEqual(mock.lastAllFriendRequestsLimit, 100)
        XCTAssertEqual(mock.receivedRequestsCallCount, 0)
        XCTAssertEqual(mock.sentRequestsCallCount, 0)
        let keptReceived = await CacheCoordinator.shared.friendRequests.load(for: "requests:received").snapshot()
        let keptSent = await CacheCoordinator.shared.friendRequests.load(for: "requests:sent").snapshot()
        XCTAssertEqual(keptReceived?.map(\.id), ["in-1", "in-2"])
        XCTAssertEqual(keptSent?.map(\.id), ["out-1"])
    }

    /// La réponse de `GET /directory/friend-requests?direction=any&status=pending`, relevée sur la route.
    func test_load_gatewayPayload_ranksEachRequestOnItsSide() async {
        let viewer = "507f1f77bcf86cd799439011"
        func person(_ id: String) -> String {
            #"{"id":"\#(id)","username":"\#(id)","displayName":"\#(id)","avatar":null,"isOnline":false,"firstName":null,"lastName":null,"contactName":null,"lastActiveAt":null}"#
        }
        let dates = #""respondedAt":null,"createdAt":"2026-11-17T10:00:00.000Z","updatedAt":"2026-11-17T10:00:00.000Z""#
        let json = #"{"success":true,"data":[{"id":"aaaaaaaaaaaaaaaaaaaaaaa1","senderId":"507f1f77bcf86cd799439022","receiverId":"\#(viewer)","message":"التقينا في المهرجان","status":"pending",\#(dates),"sender":\#(person("507f1f77bcf86cd799439022")),"receiver":\#(person(viewer)),"targetLevel":null,"messageOriginalLanguage":"ar","messageTranslation":{"language":"es","text":"¡Nos cruzamos en el festival!"},"remindedAt":null},{"id":"aaaaaaaaaaaaaaaaaaaaaaa2","senderId":"\#(viewer)","receiverId":"507f1f77bcf86cd799439033","message":"التقينا في المهرجان","status":"pending",\#(dates),"sender":\#(person(viewer)),"receiver":\#(person("507f1f77bcf86cd799439033")),"targetLevel":null,"remindedAt":null,"remindCount":0,"nextRemindAt":"2026-11-18T10:00:00.000Z"}],"pagination":{"hasMore":false,"nextCursor":null,"limit":100}}"#
        let (sut, mock) = makeSUT(viewerId: viewer)
        mock.allFriendRequestsResult = .success(JSONStub.decode(json))

        await sut.load()

        XCTAssertEqual(sut.receivedRequests.map(\.id), ["aaaaaaaaaaaaaaaaaaaaaaa1"])
        XCTAssertEqual(sut.receivedRequests.first?.sender?.id, "507f1f77bcf86cd799439022")
        XCTAssertEqual(sut.receivedRequests.first?.noteTranslations, ["es": "¡Nos cruzamos en el festival!"])
        XCTAssertEqual(sut.sentRequests.map(\.id), ["aaaaaaaaaaaaaaaaaaaaaaa2"])
        XCTAssertEqual(sut.sentRequests.first?.receiver?.id, "507f1f77bcf86cd799439033")
    }

    func test_load_freshCaches_asksNothing() async throws {
        let (sut, mock) = makeSUT()
        try await keepInCache(received: [received("in-1")], sent: [sent("out-1")], age: 0)

        await sut.load()

        XCTAssertEqual(sut.receivedRequests.map(\.id), ["in-1"])
        XCTAssertEqual(sut.sentRequests.map(\.id), ["out-1"])
        XCTAssertEqual(mock.allFriendRequestsCallCount + mock.receivedRequestsCallCount + mock.sentRequestsCallCount, 0)
    }

    /// Un cache connu mais ancien se montre d'abord ; la relecture des deux listes part ensuite, une seule fois.
    func test_load_staleCaches_showThemFirst_thenRefreshBothWithOneRead() async throws {
        let (sut, mock) = makeSUT()
        let anHourAgo: TimeInterval = 3600
        try await keepInCache(received: [received("in-old")], sent: [sent("out-old")], age: anHourAgo)
        mock.allFriendRequestsResult = .success(FriendRequestFixture.makePaginated(
            requests: [received("in-new"), sent("out-new")], limit: 100))
        var shown: [[String]] = []
        let watch = sut.$receivedRequests.dropFirst().sink { shown.append($0.map(\.id)) }

        await sut.load()
        try await waitForCondition { sut.receivedRequests.first?.id == "in-new" && sut.sentRequests.first?.id == "out-new" }

        watch.cancel()
        XCTAssertEqual(shown, [["in-old"], ["in-new"]])
        XCTAssertEqual(mock.allFriendRequestsCallCount, 1)
        XCTAssertEqual(mock.receivedRequestsCallCount + mock.sentRequestsCallCount, 0)
    }

    func test_load_pullToRefresh_ignoresFreshCachesAndReadsOnce() async throws {
        let (sut, mock) = makeSUT()
        try await keepInCache(received: [received("in-1")], sent: [sent("out-1")], age: 0)
        mock.allFriendRequestsResult = .success(FriendRequestFixture.makePaginated(
            requests: [received("in-2"), sent("out-2")], limit: 100))

        await sut.load(forceNetwork: true)

        XCTAssertEqual(sut.receivedRequests.map(\.id), ["in-2"])
        XCTAssertEqual(sut.sentRequests.map(\.id), ["out-2"])
        XCTAssertEqual(mock.allFriendRequestsCallCount, 1)
        XCTAssertEqual(mock.receivedRequestsCallCount + mock.sentRequestsCallCount, 0)
    }

    func test_load_unknownViewer_readsEachDirectionApart() async {
        let (sut, mock) = makeSUT(viewerId: nil)
        serveEachDirectionApart(mock)

        await sut.load()

        XCTAssertEqual(sut.receivedRequests.map(\.id), ["apart-in"])
        XCTAssertEqual(sut.sentRequests.map(\.id), ["apart-out"])
        XCTAssertEqual(mock.allFriendRequestsCallCount, 0)
    }

    /// Le compte a changé pendant la lecture : aucune ligne ne se range au hasard.
    func test_load_aRequestThatIsNotMine_readsEachDirectionApart() async {
        let (sut, mock) = makeSUT()
        serveEachDirectionApart(mock)
        mock.allFriendRequestsResult = .success(FriendRequestFixture.makePaginated(
            requests: [received("in-1"), FriendRequestFixture.make(id: "alien", senderId: "a", receiverId: "b")], limit: 100))

        await sut.load()

        XCTAssertEqual(sut.receivedRequests.map(\.id), ["apart-in"])
        XCTAssertEqual(sut.sentRequests.map(\.id), ["apart-out"])
    }

    func test_load_sharedReadRefusedOrUnreadable_readsEachDirectionApart() async {
        let failures: [Error] = [
            MeeshyError.server(statusCode: 400, message: "refus"),
            MeeshyError.server(statusCode: 404, message: "adresse inconnue"),
            MeeshyError.server(statusCode: 500, message: "panne"),
            MeeshyError.forbidden(reason: nil, body: nil),
            DecodingError.dataCorrupted(.init(codingPath: [], debugDescription: "illisible"))
        ]
        for failure in failures {
            let (sut, mock) = makeSUT()
            serveEachDirectionApart(mock)
            mock.allFriendRequestsResult = .failure(failure)

            await sut.load(forceNetwork: true)

            XCTAssertEqual(sut.receivedRequests.map(\.id), ["apart-in"], "\(failure)")
            XCTAssertEqual(sut.sentRequests.map(\.id), ["apart-out"], "\(failure)")
            XCTAssertEqual(sut.loadState, .loaded, "\(failure)")
            XCTAssertEqual([mock.allFriendRequestsCallCount, mock.receivedRequestsCallCount, mock.sentRequestsCallCount], [1, 1, 1], "\(failure)")
        }
    }

    /// Réseau coupé, session finie, serveur débordé : relire chaque sens échouerait pareil. Les listes montrées restent.
    func test_load_outage_keepsShownListsAndAddsNoRead() async {
        let failures: [Error] = [
            MeeshyError.network(.noConnection),
            MeeshyError.auth(.sessionExpired),
            MeeshyError.server(statusCode: 429, message: "trop de requêtes"),
            MeeshyError.server(statusCode: 503, message: "indisponible")
        ]
        for failure in failures {
            let (sut, mock) = makeSUT()
            sut.receivedRequests = [received("in-1")]
            sut.sentRequests = [sent("out-1")]
            mock.allFriendRequestsResult = .failure(failure)

            await sut.load(forceNetwork: true)

            XCTAssertEqual(sut.receivedRequests.map(\.id), ["in-1"], "\(failure)")
            XCTAssertEqual(sut.sentRequests.map(\.id), ["out-1"], "\(failure)")
            XCTAssertEqual(mock.allFriendRequestsCallCount, 1, "\(failure)")
            XCTAssertEqual(mock.receivedRequestsCallCount + mock.sentRequestsCallCount, 0, "\(failure)")
        }
    }

    /// Cent dix demandes en attente : la page commune en laisse, chaque sens se lit chez lui et le bas de liste va au bout.
    func test_load_moreThanTheSharedPage_reachesEveryRequestThroughEachDirection() async {
        let (sut, mock) = makeSUT()
        mock.allFriendRequestsResult = .success(FriendRequestFixture.makePaginated(
            requests: (0..<99).map { received("r-\($0)") } + [sent("s-0")], hasMore: true, limit: 100))
        mock.receivedRequestsResult = .success(FriendRequestFixture.makePaginated(
            requests: (0..<30).map { received("r-\($0)") }, total: 59, hasMore: true))
        mock.sentRequestsResult = .success(FriendRequestFixture.makePaginated(
            requests: (0..<30).map { sent("s-\($0)") }, total: 51, hasMore: true))
        await sut.load()

        mock.receivedRequestsResult = .success(FriendRequestFixture.makePaginated(
            requests: (30..<59).map { received("r-\($0)") }, total: 59, hasMore: false, offset: 30))
        mock.sentRequestsResult = .success(FriendRequestFixture.makePaginated(
            requests: (30..<51).map { sent("s-\($0)") }, total: 51, hasMore: false, offset: 30))
        await sut.receivedRowAppeared(id: "r-29")
        await sut.sentRowAppeared(id: "s-29")

        XCTAssertEqual(sut.receivedRequests.map(\.id), (0..<59).map { "r-\($0)" })
        XCTAssertEqual(sut.sentRequests.map(\.id), (0..<51).map { "s-\($0)" })
        XCTAssertEqual([mock.lastReceivedOffset, mock.lastSentOffset], [30, 30])
        XCTAssertFalse(sut.receivedHasMore)
        XCTAssertFalse(sut.sentHasMore)
    }

    /// Soixante demandes tiennent dans la page commune : tout est là d'un coup, et le bas de liste n'en répète aucune.
    func test_load_fullListsWithinTheSharedPage_areWholeAndNeverRepeated() async {
        let (sut, mock) = makeSUT()
        let everyone = (0..<35).map { received("r-\($0)") } + (0..<25).map { sent("s-\($0)") }
        mock.allFriendRequestsResult = .success(FriendRequestFixture.makePaginated(requests: everyone, limit: 100))
        await sut.load()

        await sut.receivedRowAppeared(id: "r-34")
        await sut.sentRowAppeared(id: "s-24")

        XCTAssertEqual(sut.receivedRequests.map(\.id), (0..<35).map { "r-\($0)" })
        XCTAssertEqual(sut.sentRequests.map(\.id), (0..<25).map { "s-\($0)" })
        XCTAssertEqual([mock.receivedRequestsCallCount, mock.sentRequestsCallCount], [0, 0], "tout est là : rien à redemander")
    }

    /// Une relecture des seules reçues, page par page, rouvre leur bas de liste : la fin connue était celle de la lecture d'avant.
    func test_loadReceived_afterAWholeSharedRead_reachesTheNextPageAgain() async {
        let (sut, mock) = makeSUT()
        mock.allFriendRequestsResult = .success(FriendRequestFixture.makePaginated(
            requests: (0..<35).map { received("r-\($0)") }, limit: 100))
        await sut.load()
        mock.receivedRequestsResult = .success(FriendRequestFixture.makePaginated(
            requests: (0..<30).map { received("r-\($0)") }, total: 36, hasMore: true))
        await sut.loadReceived(forceNetwork: true)

        mock.receivedRequestsResult = .success(FriendRequestFixture.makePaginated(
            requests: (30..<36).map { received("r-\($0)") }, total: 36, hasMore: false, offset: 30))
        await sut.receivedRowAppeared(id: "r-29")

        XCTAssertEqual(sut.receivedRequests.map(\.id), (0..<36).map { "r-\($0)" })
        XCTAssertEqual(mock.lastReceivedOffset, 30)
    }

    /// Déjà plus de cent demandes reçues connues : la page commune n'y suffirait pas, elle ne se demande pas.
    func test_load_receivedAlreadyBeyondTheSharedPage_readsEachDirectionAtOnce() async {
        let (sut, mock) = makeSUT()
        serveEachDirectionApart(mock)
        for index in 0...100 { FriendshipCache.shared.didReceiveRequest(from: "peer-\(index)", requestId: "req-\(index)") }

        await sut.load()

        XCTAssertEqual([mock.allFriendRequestsCallCount, mock.receivedRequestsCallCount, mock.sentRequestsCallCount], [0, 1, 1])
        XCTAssertEqual(sut.receivedRequests.map(\.id), ["apart-in"])
    }

    /// Soixante reçues et quarante et une envoyées : la page commune n'y suffirait pas non plus, aucune lecture n'est perdue.
    func test_load_bothDirectionsTogetherBeyondTheSharedPage_readsEachDirectionAtOnce() async {
        let (sut, mock) = makeSUT()
        serveEachDirectionApart(mock)
        for index in 0..<60 { FriendshipCache.shared.didReceiveRequest(from: "in-\(index)", requestId: "req-in-\(index)") }
        for index in 0..<41 { FriendshipCache.shared.didSendRequest(to: "out-\(index)", requestId: "req-out-\(index)") }

        await sut.load()

        XCTAssertEqual([mock.allFriendRequestsCallCount, mock.receivedRequestsCallCount, mock.sentRequestsCallCount], [0, 1, 1])
        XCTAssertEqual(sut.sentRequests.map(\.id), ["apart-out"])
    }

    /// Seules les demandes en attente se montrent, même si une réponse en rend d'autres.
    func test_load_answeredRequestsInTheSharedRead_areLeftOut() async {
        let (sut, mock) = makeSUT()
        mock.allFriendRequestsResult = .success(FriendRequestFixture.makePaginated(requests: [
            received("in-1"), sent("out-1"),
            FriendRequestFixture.make(id: "in-friend", senderId: "alice", receiverId: "me", status: "accepted"),
            FriendRequestFixture.make(id: "out-friend", senderId: "me", receiverId: "bob", status: "accepted")
        ], limit: 100))

        await sut.load()

        XCTAssertEqual(sut.receivedRequests.map(\.id), ["in-1"])
        XCTAssertEqual(sut.sentRequests.map(\.id), ["out-1"])
    }

    /// L'écran se ferme (la personne sort, ou change de compte) pendant la lecture : sa réponse ne s'affiche ni ne se garde,
    /// comme quand chaque lecture s'arrêtait avec l'écran.
    func test_load_screenLeftDuringTheSharedRead_showsAndKeepsNothing() async throws {
        let (sut, mock) = makeSUT()
        let (held, release) = AsyncStream<Void>.makeStream()
        mock.whileReadingAllFriendRequests = { for await _ in held {} }
        mock.allFriendRequestsResult = .success(FriendRequestFixture.makePaginated(
            requests: [received("in-late"), sent("out-late")], limit: 100))

        let opening = Task { await sut.load() }
        try await waitForCondition { mock.allFriendRequestsCallCount == 1 }
        opening.cancel()
        release.finish()
        await opening.value

        XCTAssertTrue(sut.receivedRequests.isEmpty)
        XCTAssertTrue(sut.sentRequests.isEmpty)
        let keptReceived = await CacheCoordinator.shared.friendRequests.load(for: "requests:received").snapshot()
        let keptSent = await CacheCoordinator.shared.friendRequests.load(for: "requests:sent").snapshot()
        XCTAssertNil(keptReceived)
        XCTAssertNil(keptSent)
        XCTAssertEqual(mock.receivedRequestsCallCount + mock.sentRequestsCallCount, 0)
    }

    // MARK: - user:updated (#9307)

    func test_userUpdated_repaintsTheDesignatedPartyOfReceivedAndSentRequests() async throws {
        let updates = PassthroughSubject<UserUpdatedEvent, Never>()
        let sut = RequestsViewModel(friendService: MockFriendService(), offlineQueue: MockOfflineQueue(),
                                    profileUpdates: updates.eraseToAnyPublisher())
        sut.receivedRequests = [FriendRequestFixture.make(id: "in", senderId: "bob", receiverId: "me", senderUsername: "bob")]
        sut.sentRequests = [FriendRequestFixture.make(id: "out", senderId: "me", receiverId: "bob",
                                                      senderUsername: "me", receiverUsername: "bob")]
        let repainted = expectation(description: "demandes repeintes")
        let watch = sut.$sentRequests.dropFirst().sink { _ in repainted.fulfill() }
        let json = #"{"userId":"bob","changes":{"displayName":"Bobby","firstName":null,"lastName":null,"username":"bobby"}}"#

        updates.send(try JSONDecoder().decode(UserUpdatedEvent.self, from: Data(json.utf8)))

        await fulfillment(of: [repainted], timeout: 1)
        watch.cancel()
        XCTAssertEqual(sut.receivedRequests.first?.sender?.username, "bobby")
        XCTAssertEqual(sut.sentRequests.first?.receiver?.name, "Bobby")
        XCTAssertEqual(sut.sentRequests.first?.sender?.username, "me")
    }
}
