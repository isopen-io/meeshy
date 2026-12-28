import XCTest
@testable import MeeshySDK

final class FriendshipCacheTests: XCTestCase {

    private func makeSUT() -> FriendshipCache {
        let cache = FriendshipCache.shared
        cache.clear()
        return cache
    }

    // MARK: - Default State

    func test_status_unknownUser_returnsNone() {
        let sut = makeSUT()
        XCTAssertEqual(sut.status(for: "unknown-user"), .none)
    }

    func test_isFriend_unknownUser_returnsFalse() {
        let sut = makeSUT()
        XCTAssertFalse(sut.isFriend("unknown-user"))
    }

    func test_isHydrated_afterClear_returnsFalse() {
        let sut = makeSUT()
        XCTAssertFalse(sut.isHydrated)
    }

    func test_friendCount_afterClear_returnsZero() {
        let sut = makeSUT()
        XCTAssertEqual(sut.friendCount, 0)
    }

    func test_pendingReceivedCount_afterClear_returnsZero() {
        let sut = makeSUT()
        XCTAssertEqual(sut.pendingReceivedCount, 0)
    }

    // MARK: - didSendRequest

    func test_didSendRequest_setsStatusToPendingSent() {
        let sut = makeSUT()
        sut.didSendRequest(to: "user-1", requestId: "req-1")
        XCTAssertEqual(sut.status(for: "user-1"), .pendingSent(requestId: "req-1"))
    }

    func test_didSendRequest_doesNotMakeUserFriend() {
        let sut = makeSUT()
        sut.didSendRequest(to: "user-1", requestId: "req-1")
        XCTAssertFalse(sut.isFriend("user-1"))
    }

    // MARK: - didAcceptRequest

    func test_didAcceptRequest_setsStatusToFriend() {
        let sut = makeSUT()
        sut.didReceiveRequest(from: "user-2", requestId: "req-2")
        sut.didAcceptRequest(from: "user-2")
        XCTAssertEqual(sut.status(for: "user-2"), .friend)
    }

    func test_didAcceptRequest_makesIsFriendTrue() {
        let sut = makeSUT()
        sut.didReceiveRequest(from: "user-2", requestId: "req-2")
        sut.didAcceptRequest(from: "user-2")
        XCTAssertTrue(sut.isFriend("user-2"))
    }

    func test_didAcceptRequest_incrementsFriendCount() {
        let sut = makeSUT()
        sut.didAcceptRequest(from: "user-2")
        XCTAssertEqual(sut.friendCount, 1)
    }

    func test_didAcceptRequest_removesPendingReceived() {
        let sut = makeSUT()
        sut.didReceiveRequest(from: "user-2", requestId: "req-2")
        XCTAssertEqual(sut.pendingReceivedCount, 1)
        sut.didAcceptRequest(from: "user-2")
        XCTAssertEqual(sut.pendingReceivedCount, 0)
    }

    // MARK: - didRejectRequest

    func test_didRejectRequest_setsStatusToNone() {
        let sut = makeSUT()
        sut.didReceiveRequest(from: "user-3", requestId: "req-3")
        sut.didRejectRequest(from: "user-3")
        XCTAssertEqual(sut.status(for: "user-3"), .none)
    }

    func test_didRejectRequest_decrementsPendingReceivedCount() {
        let sut = makeSUT()
        sut.didReceiveRequest(from: "user-3", requestId: "req-3")
        sut.didRejectRequest(from: "user-3")
        XCTAssertEqual(sut.pendingReceivedCount, 0)
    }

    // MARK: - didReceiveRequest

    func test_didReceiveRequest_setsStatusToPendingReceived() {
        let sut = makeSUT()
        sut.didReceiveRequest(from: "user-4", requestId: "req-4")
        XCTAssertEqual(sut.status(for: "user-4"), .pendingReceived(requestId: "req-4"))
    }

    func test_didReceiveRequest_incrementsPendingReceivedCount() {
        let sut = makeSUT()
        sut.didReceiveRequest(from: "user-4", requestId: "req-4")
        XCTAssertEqual(sut.pendingReceivedCount, 1)
    }

    // MARK: - pendingCount

    /// Les deux sens comptent ensemble ; une demande acceptée ou annulée n'attend plus.
    func test_pendingCount_countsReceivedAndSentStillWaiting() {
        let sut = makeSUT()
        XCTAssertEqual(sut.pendingCount, 0)
        sut.didReceiveRequest(from: "in-1", requestId: "r1")
        sut.didReceiveRequest(from: "in-2", requestId: "r2")
        sut.didSendRequest(to: "out-1", requestId: "r3")
        sut.didSendRequest(to: "out-2", requestId: "r4")
        XCTAssertEqual(sut.pendingCount, 4)

        sut.didAcceptRequest(from: "in-1")
        sut.didCancelRequest(to: "out-1")

        XCTAssertEqual(sut.pendingCount, 2)
    }

    // MARK: - didCancelRequest

    func test_didCancelRequest_setsStatusToNone() {
        let sut = makeSUT()
        sut.didSendRequest(to: "user-5", requestId: "req-5")
        sut.didCancelRequest(to: "user-5")
        XCTAssertEqual(sut.status(for: "user-5"), .none)
    }

    // MARK: - Rollbacks

    func test_rollbackSendRequest_revertsToNone() {
        let sut = makeSUT()
        sut.didSendRequest(to: "user-6", requestId: "req-6")
        sut.rollbackSendRequest(to: "user-6")
        XCTAssertEqual(sut.status(for: "user-6"), .none)
    }

    func test_rollbackAccept_revertsToPendingReceived() {
        let sut = makeSUT()
        sut.didReceiveRequest(from: "user-7", requestId: "req-7")
        sut.didAcceptRequest(from: "user-7")
        XCTAssertEqual(sut.status(for: "user-7"), .friend)

        sut.rollbackAccept(senderId: "user-7", requestId: "req-7")
        XCTAssertEqual(sut.status(for: "user-7"), .pendingReceived(requestId: "req-7"))
        XCTAssertFalse(sut.isFriend("user-7"))
    }

    func test_rollbackReject_revertsToPendingReceived() {
        let sut = makeSUT()
        sut.didReceiveRequest(from: "user-8", requestId: "req-8")
        sut.didRejectRequest(from: "user-8")
        XCTAssertEqual(sut.status(for: "user-8"), .none)

        sut.rollbackReject(senderId: "user-8", requestId: "req-8")
        XCTAssertEqual(sut.status(for: "user-8"), .pendingReceived(requestId: "req-8"))
    }

    // MARK: - clear

    func test_clear_resetsEverything() {
        let sut = makeSUT()
        sut.didSendRequest(to: "a", requestId: "r1")
        sut.didReceiveRequest(from: "b", requestId: "r2")
        sut.didAcceptRequest(from: "c")

        sut.clear()

        XCTAssertEqual(sut.status(for: "a"), .none)
        XCTAssertEqual(sut.status(for: "b"), .none)
        XCTAssertEqual(sut.status(for: "c"), .none)
        XCTAssertFalse(sut.isHydrated)
        XCTAssertEqual(sut.friendCount, 0)
        XCTAssertEqual(sut.pendingReceivedCount, 0)
        XCTAssertTrue(sut.friendIds.isEmpty)
    }

    // MARK: - friendIds

    func test_friendIds_containsAcceptedUsers() {
        let sut = makeSUT()
        sut.didAcceptRequest(from: "friend-1")
        sut.didAcceptRequest(from: "friend-2")
        XCTAssertTrue(sut.friendIds.contains("friend-1"))
        XCTAssertTrue(sut.friendIds.contains("friend-2"))
        XCTAssertEqual(sut.friendIds.count, 2)
    }

    // MARK: - didRemoveFriend

    func test_didRemoveFriend_dropsUserFromFriendSet() {
        let sut = makeSUT()
        sut.didAcceptRequest(from: "friend-x")
        XCTAssertTrue(sut.isFriend("friend-x"))

        sut.didRemoveFriend("friend-x")

        XCTAssertFalse(sut.isFriend("friend-x"))
        XCTAssertEqual(sut.status(for: "friend-x"), .none)
    }

    // MARK: - version (reactive observation)

    /// Every mutation must bump `version` on the main actor. ViewModels rely
    /// on this — they subscribe to `$version` to re-render the rest of the
    /// app when the cache changes, instead of polling.
    @MainActor
    func test_version_incrementsOnEachMutation() async {
        let sut = makeSUT()
        await yieldMainActor()
        let initial = sut.version

        sut.didSendRequest(to: "v1", requestId: "r1")
        await yieldMainActor()
        XCTAssertGreaterThan(sut.version, initial, "didSendRequest must bump version")

        let afterSend = sut.version
        sut.didReceiveRequest(from: "v2", requestId: "r2")
        await yieldMainActor()
        XCTAssertGreaterThan(sut.version, afterSend, "didReceiveRequest must bump version")

        let afterReceive = sut.version
        sut.didAcceptRequest(from: "v2")
        await yieldMainActor()
        XCTAssertGreaterThan(sut.version, afterReceive, "didAcceptRequest must bump version")

        let afterAccept = sut.version
        sut.didCancelRequest(to: "v1")
        await yieldMainActor()
        XCTAssertGreaterThan(sut.version, afterAccept, "didCancelRequest must bump version")
    }

    /// `clear()` is also a mutation — observers (eg. logout flows that flush
    /// per-user UI state) must see the bump too.
    @MainActor
    func test_version_incrementsOnClear() async {
        let sut = makeSUT()
        sut.didAcceptRequest(from: "x")
        await yieldMainActor()
        let before = sut.version

        sut.clear()
        await yieldMainActor()

        XCTAssertGreaterThan(sut.version, before)
    }

    /// Bumps run through `Task { @MainActor }`, so we yield to let scheduled
    /// tasks land before asserting. One `Task.yield()` is enough — the bumps
    /// don't await further work.
    private func yieldMainActor() async {
        for _ in 0..<3 { await Task.yield() }
    }

    // MARK: - cache-08 — seed hors-ligne depuis les stores persistés

    private func makeRequest(id: String, senderId: String, receiverId: String, status: String) -> FriendRequest {
        FriendRequest(
            id: id, senderId: senderId, receiverId: receiverId, message: nil,
            status: status, sender: nil, receiver: nil,
            respondedAt: nil, createdAt: Date(), updatedAt: nil
        )
    }

    func test_hydrate_serviceThrowsAndSeedSourcePopulated_servesSeededStatuses() async {
        let sut = makeSUT()
        let service = ThrowingFriendService()

        let seedRequest = makeRequest(id: "req-1", senderId: "bob", receiverId: "me", status: "pending")
        await sut.hydrate(friendService: service, seedSource: { @Sendable in
            (
                friends: [FriendRequestUser(id: "friend-1", username: "f1", firstName: nil, lastName: nil, displayName: nil, avatar: nil, isOnline: nil, lastActiveAt: nil)],
                received: [seedRequest],
                sent: []
            )
        })

        XCTAssertEqual(sut.status(for: "friend-1"), .friend,
                       "cold start offline : un vrai ami ne doit plus afficher .none (bouton Ajouter)")
        XCTAssertEqual(sut.status(for: "bob"), .pendingReceived(requestId: "req-1"))
        XCTAssertEqual(sut.pendingReceivedCount, 1)
    }

    func test_hydrate_serviceThrows_doesNotMarkHydrated() async {
        let sut = makeSUT()
        let service = ThrowingFriendService()

        await sut.hydrate(friendService: service, seedSource: { @Sendable in nil })

        XCTAssertFalse(sut.isHydrated, "le seed ne pose jamais _isHydrated — le réseau doit rester tenté")
    }

    func test_hydrate_serviceSucceeds_networkResultOverwritesSeed() async {
        let sut = makeSUT()
        let service = ThrowingFriendService()
        service.receivedResult = .success([makeRequest(id: "req-net", senderId: "carol", receiverId: "me", status: "pending")])
        service.sentResult = .success([])

        await sut.hydrate(friendService: service, seedSource: { @Sendable in
            (
                friends: [FriendRequestUser(id: "ghost", username: "g", firstName: nil, lastName: nil, displayName: nil, avatar: nil, isOnline: nil, lastActiveAt: nil)],
                received: [], sent: []
            )
        })

        XCTAssertEqual(sut.status(for: "ghost"), .none,
                       "le réseau écrase le seed dès qu'il répond (applyHydration removeAll)")
        XCTAssertEqual(sut.status(for: "carol"), .pendingReceived(requestId: "req-net"))
        XCTAssertTrue(sut.isHydrated)
    }

    /// La pastille rouge du bouton Amis (vue Amis v2, #22468) : les demandes reçues ET les montées de cercle en
    /// attente. Une montée est une demande reçue `pending` qui vise un cran (`targetLevel`), même venant d'un ami.
    func test_hydrate_pendingReceivedCount_countsRequestsAndCircleRaises() async {
        let sut = makeSUT()
        let service = ThrowingFriendService()
        service.receivedResult = .success([
            makeRequest(id: "req-ami", senderId: "ami", receiverId: "me", status: "accepted"),
            FriendRequest(id: "raise-ami", senderId: "ami", receiverId: "me", status: "pending",
                          createdAt: Date(), targetLevel: "CLOSE"),
            makeRequest(id: "req-bob", senderId: "bob", receiverId: "me", status: "pending"),
        ])
        service.sentResult = .success([])

        await sut.hydrate(friendService: service, seedSource: { @Sendable in nil })

        XCTAssertTrue(sut.isFriend("ami"))
        XCTAssertEqual(sut.pendingReceivedCount, 2, "la demande de Bob et la montée de cercle d'un ami")
        XCTAssertEqual(sut.pendingReceivedRequestId(from: "ami"), "raise-ami", "la montée attend ma réponse : « À répondre »")
        XCTAssertEqual(sut.pendingReceivedRequestId(from: "bob"), "req-bob")
        XCTAssertNil(sut.pendingReceivedRequestId(from: "personne"))

        sut.didAcceptRequest(from: "ami")
        XCTAssertNil(sut.pendingReceivedRequestId(from: "ami"), "acceptée, elle quitte « À répondre »")
    }

    // MARK: - Un seul flux de pages au lancement (#26653)

    func test_hydrate_knowingWhoReads_sortsBothDirectionsFromOneRead() async {
        let sut = makeSUT()
        let service = ThrowingFriendService()
        service.receivedResult = .success([makeRequest(id: "r-in", senderId: "carol", receiverId: "me", status: "pending")])
        service.sentResult = .success([
            makeRequest(id: "r-out", senderId: "me", receiverId: "dan", status: "pending"),
            makeRequest(id: "r-ami", senderId: "me", receiverId: "eve", status: "accepted"),
        ])

        await sut.hydrate(friendService: service, viewerId: "me", seedSource: { @Sendable in nil })

        XCTAssertEqual(service.reads, ["any"])
        XCTAssertEqual(sut.status(for: "carol"), .pendingReceived(requestId: "r-in"))
        XCTAssertEqual(sut.status(for: "dan"), .pendingSent(requestId: "r-out"))
        XCTAssertEqual(sut.status(for: "eve"), .friend)
        XCTAssertTrue(sut.isHydrated)
    }

    /// Une ligne dont je ne suis ni l'un ni l'autre bout inverserait une demande : le sens se redemande à la passerelle.
    func test_hydrate_aLineThatIsNotMine_asksTheGatewayForEachDirection() async {
        let sut = makeSUT()
        let service = ThrowingFriendService()
        service.receivedResult = .success([makeRequest(id: "r-in", senderId: "carol", receiverId: "me", status: "pending")])
        service.sentResult = .success([])

        await sut.hydrate(friendService: service, viewerId: "un-autre", seedSource: { @Sendable in nil })

        XCTAssertEqual(service.reads.sorted(), ["any", "received", "sent"])
        XCTAssertEqual(sut.status(for: "carol"), .pendingReceived(requestId: "r-in"))
    }

    func test_pendingRequests_followsTheCursor_soABusyAccountLosesNone() async throws {
        let service = PagedFriendService(pages: [
            [makeRequest(id: "r1", senderId: "a", receiverId: "me", status: "pending")],
            [makeRequest(id: "r2", senderId: "me", receiverId: "b", status: "pending")],
        ])

        let requests = try await service.pendingRequests()

        XCTAssertEqual(requests.map(\.id), ["r1", "r2"])
        XCTAssertEqual(service.asked, ["any pending -", "any pending 1"])
        let sorted = try XCTUnwrap(FriendRequestsByDirection(requests, viewerId: "me"))
        XCTAssertEqual(sorted.received.map(\.id), ["r1"])
        XCTAssertEqual(sorted.sent.map(\.id), ["r2"])
        XCTAssertNil(FriendRequestsByDirection(requests, viewerId: "personne"))
    }
}

/// Une passerelle qui sert une page par curseur : le curseur est le rang de la page suivante.
private final class PagedFriendService: FriendServiceProviding, @unchecked Sendable {
    private let pages: [[FriendRequest]]
    private(set) var asked: [String] = []

    init(pages: [[FriendRequest]]) { self.pages = pages }

    func friendRequests(
        direction: FriendRequestDirection, status: String?, q: String?, cursor: String?, limit: Int
    ) async throws -> PaginatedAPIResponse<[FriendRequest]> {
        asked.append("\(direction.rawValue) \(status ?? "-") \(cursor ?? "-")")
        let rank = cursor.flatMap(Int.init) ?? 0
        let next = rank + 1 < pages.count ? String(rank + 1) : nil
        return PaginatedAPIResponse(
            success: true, data: pages[rank],
            pagination: CursorPagination(nextCursor: next, hasMore: next != nil, limit: limit), error: nil
        )
    }

    func receivedRequests(offset: Int, limit: Int) async throws -> OffsetPaginatedAPIResponse<[FriendRequest]> {
        throw MeeshyError.network(.noConnection)
    }
    func sentRequests(offset: Int, limit: Int) async throws -> OffsetPaginatedAPIResponse<[FriendRequest]> {
        throw MeeshyError.network(.noConnection)
    }
    func allFriendRequests(status: String?, offset: Int, limit: Int) async throws -> OffsetPaginatedAPIResponse<[FriendRequest]> {
        throw MeeshyError.network(.noConnection)
    }
    func sendFriendRequest(receiverId: String, message: String?) async throws -> FriendRequest {
        throw MeeshyError.network(.noConnection)
    }
    func respond(requestId: String, accepted: Bool) async throws -> FriendRequest {
        throw MeeshyError.network(.noConnection)
    }
    func deleteRequest(requestId: String) async throws {}
    func sendEmailInvitation(email: String) async throws {}
}


/// Stub service : échec par défaut sur les 2 fetchs d'hydratation,
/// stubbable par test ; le reste du protocole échoue bruyamment.
private final class ThrowingFriendService: FriendServiceProviding, @unchecked Sendable {
    var receivedResult: Result<[FriendRequest], Error> = .failure(MeeshyError.network(.noConnection))
    var sentResult: Result<[FriendRequest], Error> = .failure(MeeshyError.network(.noConnection))
    private let readLog = Locked<[String]>([])
    var reads: [String] { readLog.read { $0 } }

    func receivedRequests(offset: Int, limit: Int) async throws -> OffsetPaginatedAPIResponse<[FriendRequest]> {
        readLog.mutate { $0.append("received") }
        let items = try receivedResult.get()
        return OffsetPaginatedAPIResponse(
            success: true, data: items,
            pagination: OffsetPagination(total: items.count, hasMore: false, limit: limit, offset: 0),
            error: nil
        )
    }
    func sentRequests(offset: Int, limit: Int) async throws -> OffsetPaginatedAPIResponse<[FriendRequest]> {
        readLog.mutate { $0.append("sent") }
        let items = try sentResult.get()
        return OffsetPaginatedAPIResponse(
            success: true, data: items,
            pagination: OffsetPagination(total: items.count, hasMore: false, limit: limit, offset: 0),
            error: nil
        )
    }
    func allFriendRequests(status: String?, offset: Int, limit: Int) async throws -> OffsetPaginatedAPIResponse<[FriendRequest]> {
        readLog.mutate { $0.append("any") }
        let items = try sentResult.get() + receivedResult.get()
        return OffsetPaginatedAPIResponse(
            success: true, data: items,
            pagination: OffsetPagination(total: items.count, hasMore: false, limit: limit, offset: 0),
            error: nil
        )
    }
    func sendFriendRequest(receiverId: String, message: String?) async throws -> FriendRequest {
        throw MeeshyError.network(.noConnection)
    }
    func respond(requestId: String, accepted: Bool) async throws -> FriendRequest {
        throw MeeshyError.network(.noConnection)
    }
    func deleteRequest(requestId: String) async throws {}
    func sendEmailInvitation(email: String) async throws {}
}
