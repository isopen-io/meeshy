import XCTest
import Combine
import GRDB
@testable import MeeshySDK

/// #23310 — une identité qui change atteint la liste déjà en cache. Le delta de liste ne resert pas une conversation
/// dont seule l'identité d'un participant change : `user:identity-updated` la ramène en temps réel, et la relecture
/// des interlocuteurs la ramène au retour en ligne.
final class InterlocutorIdentityRefreshTests: XCTestCase {

    private let peer = "6af0a27725caf55003c42035"

    private func ring(_ item: String) -> ServedProfileDecorItem {
        ServedProfileDecorItem(pack: "cadres-illustres", item: item, origin: .builtin)
    }

    private func direct(_ id: String, peer: String, ring: ServedProfileDecorItem? = nil, avatar: String? = nil) -> MeeshyConversation {
        var row = MeeshyConversation(id: id, identifier: id, type: .direct, title: "Talkie Deux",
                                     participantUserId: peer, participantUsername: "talkiedeux", participantAvatarURL: avatar)
        row.participantRing = ring
        return row
    }

    private func group(_ id: String) -> MeeshyConversation {
        MeeshyConversation(id: id, identifier: id, type: .group, title: "Groupe")
    }

    private func talkieDeux(ring: ServedProfileDecorItem?, version: String, name: String = "Talkie Deux", avatar: String? = nil) -> KnownPerson {
        KnownPerson(id: peer, name: name, username: "talkiedeux", avatarURL: avatar, ring: ring, identityVersion: version)
    }

    private func makeCache() throws -> CacheCoordinator {
        let db = try DatabaseQueue()
        try AppDatabase.runMigrations(on: db)
        return CacheCoordinator(messageSocket: MockMessageSocket(), socialSocket: MockSocialSocket(), db: db)
    }

    private func list(_ cache: CacheCoordinator) async -> [MeeshyConversation] {
        await cache.conversations.load(for: "list").snapshot() ?? []
    }

    // MARK: - La règle de la ligne

    func test_wearingIdentity_directOfThatPerson_takesRingAvatarAndName() throws {
        let worn = try XCTUnwrap(direct("c1", peer: peer).wearingIdentity(
            talkieDeux(ring: ring("cercle-runique"), version: "9a7683f5615e0ce5", name: "Talkie 2", avatar: "a.jpg")))
        XCTAssertEqual(worn.participantRing, ring("cercle-runique"))
        XCTAssertEqual(worn.participantAvatarURL, "a.jpg")
        XCTAssertEqual(worn.title, "Talkie 2")
    }

    func test_wearingIdentity_servedWithoutRingOrAvatar_removesThem() throws {
        let row = direct("c1", peer: peer, ring: ring("cercle-runique"), avatar: "old.jpg")
        let worn = try XCTUnwrap(row.wearingIdentity(talkieDeux(ring: nil, version: "00000002")))
        XCTAssertNil(worn.participantRing)
        XCTAssertNil(worn.participantAvatarURL)
    }

    func test_wearingIdentity_otherPersonOrGroupOrNothingNew_returnsNil() {
        let person = talkieDeux(ring: ring("cercle-runique"), version: "1")
        XCTAssertNil(direct("c1", peer: "someone-else").wearingIdentity(person))
        XCTAssertNil(group("g1").wearingIdentity(person))
        XCTAssertNil(direct("c1", peer: peer, ring: ring("cercle-runique")).wearingIdentity(person))
    }

    func test_ids_directInterlocutorsInListOrder_onceEach_bounded() {
        let rows = [direct("c1", peer: "b"), group("g"), direct("c2", peer: "a"), direct("c3", peer: "b")]
        XCTAssertEqual(InterlocutorIdentities.ids(in: rows), ["b", "a"])
        XCTAssertEqual(InterlocutorIdentities.ids(in: rows, limit: 1), ["b"])
    }

    // MARK: - Le repeintre

    func test_apply_eventAtANewVersion_repaintsTheCachedDirectRow() async throws {
        let cache = try makeCache()
        try await cache.conversations.save([direct("c1", peer: peer), group("g1")], for: "list")
        let refresher = StubRefresher(refreshed: talkieDeux(ring: ring("cercle-runique"), version: "9a7683f5615e0ce5"))
        let sut = InterlocutorIdentityRepainter(cache: cache, refresher: refresher)

        let changed = await sut.apply(UserIdentityUpdatedEvent(userId: peer, identityVersion: "9a7683f5615e0ce5"))

        XCTAssertTrue(changed)
        let rows = await list(cache)
        XCTAssertEqual(rows.first { $0.id == "c1" }?.participantRing, ring("cercle-runique"))
        XCTAssertEqual(refresher.refreshedRefs, [IdentityRef(id: peer, identityVersion: "9a7683f5615e0ce5")])
    }

    func test_apply_identityNotObtained_leavesTheListUntouched() async throws {
        let cache = try makeCache()
        try await cache.conversations.save([direct("c1", peer: peer)], for: "list")
        let sut = InterlocutorIdentityRepainter(cache: cache, refresher: StubRefresher(refreshed: nil))

        let changed = await sut.apply(UserIdentityUpdatedEvent(userId: peer, identityVersion: "9a7683f5615e0ce5"))

        XCTAssertFalse(changed)
        let rows = await list(cache)
        XCTAssertNil(rows.first?.participantRing)
    }

    func test_revalidate_readsTheDirectInterlocutors_andRepaintsWhatChanged() async throws {
        let cache = try makeCache()
        try await cache.conversations.save([direct("c1", peer: peer), group("g1")], for: "list")
        let refresher = StubRefresher(revalidated: [talkieDeux(ring: ring("cercle-runique"), version: "2")])
        let sut = InterlocutorIdentityRepainter(cache: cache, refresher: refresher)

        let changed = await sut.revalidate()

        XCTAssertTrue(changed)
        XCTAssertEqual(refresher.revalidatedIds, [[peer]])
        let rows = await list(cache)
        XCTAssertEqual(rows.first { $0.id == "c1" }?.participantRing, ring("cercle-runique"))
    }

    func test_revalidate_withinTheInterval_readsOnce_unlessForced() async throws {
        let cache = try makeCache()
        try await cache.conversations.save([direct("c1", peer: peer)], for: "list")
        let refresher = StubRefresher(revalidated: [])
        let sut = InterlocutorIdentityRepainter(cache: cache, refresher: refresher, revalidationInterval: 300)

        _ = await sut.revalidate()
        _ = await sut.revalidate()
        XCTAssertEqual(refresher.revalidatedIds.count, 1)

        _ = await sut.revalidate(force: true)
        XCTAssertEqual(refresher.revalidatedIds.count, 2)
    }

    // MARK: - Le résolveur

    private func identities(_ people: [PersonIdentity]) -> APIResponse<PersonIdentitiesPayload> {
        APIResponse(success: true, data: PersonIdentitiesPayload(people: people), error: nil)
    }

    private func served(version: String, ring item: String?) -> PersonIdentity {
        PersonIdentity(id: peer, username: "talkiedeux", displayName: "Talkie Deux", avatar: nil,
                       profileDecor: item.map { PersonIdentityDecor(avatarRing: ring($0)) }, identityVersion: version)
    }

    func test_refreshed_cachedAtAnOldVersion_readsTheNewOne() async {
        let known = KnownPeopleCache(fileURL: nil, capacity: 100)
        known.waitUntilRestored()
        known.remember([talkieDeux(ring: nil, version: "f00f00f00f00f00f")])
        let api = MockAPIClient()
        api.stub("/users/identities", result: identities([served(version: "9a7683f5615e0ce5", ring: "cercle-runique")]))
        let sut = IdentityRefResolver(service: PersonIdentitiesService(api: api), cache: known)

        let person = await sut.refreshed(IdentityRef(id: peer, identityVersion: "9a7683f5615e0ce5"))

        XCTAssertEqual(person?.ring, ring("cercle-runique"))
        XCTAssertEqual(known.ring(for: peer), ring("cercle-runique"))
    }

    func test_refreshed_alreadyAtThatVersion_readsNothing() async {
        let known = KnownPeopleCache(fileURL: nil, capacity: 100)
        known.waitUntilRestored()
        known.remember([talkieDeux(ring: ring("cercle-runique"), version: "9a7683f5615e0ce5")])
        let api = MockAPIClient()
        let sut = IdentityRefResolver(service: PersonIdentitiesService(api: api), cache: known)

        let person = await sut.refreshed(IdentityRef(id: peer, identityVersion: "9a7683f5615e0ce5"))

        XCTAssertEqual(person?.ring, ring("cercle-runique"))
        XCTAssertEqual(api.requestCount, 0)
    }

    func test_revalidated_readsEvenAKnownVersion_andRemembersWhatIsServed() async {
        let known = KnownPeopleCache(fileURL: nil, capacity: 100)
        known.waitUntilRestored()
        known.remember([talkieDeux(ring: nil, version: "f00f00f00f00f00f")])
        let api = MockAPIClient()
        api.stub("/users/identities", result: identities([served(version: "9a7683f5615e0ce5", ring: "cercle-runique")]))
        let sut = IdentityRefResolver(service: PersonIdentitiesService(api: api), cache: known)

        let people = await sut.revalidated([peer, peer, ""])

        XCTAssertEqual(people.map(\.id), [peer])
        XCTAssertEqual(api.requestCount, 1)
        XCTAssertEqual(known.person(for: peer)?.identityVersion, "9a7683f5615e0ce5")
    }

    // MARK: - Le relais

    func test_relay_identityUpdatedEvent_repaintsTheListAndPublishesIt() async throws {
        let socket = MockMessageSocket()
        let cache = try makeCache()
        try await cache.conversations.save([direct("c1", peer: peer)], for: "list")
        let repainter = InterlocutorIdentityRepainter(
            cache: cache, refresher: StubRefresher(refreshed: talkieDeux(ring: ring("cercle-runique"), version: "9a7683f5615e0ce5")))
        let published = expectation(description: "didChange")
        let sut = InterlocutorIdentityRelay(repainter: repainter, didChange: { published.fulfill() })
        await sut.start(socket: socket, listChanges: Empty().eraseToAnyPublisher())

        socket.userIdentityUpdated.send(UserIdentityUpdatedEvent(userId: peer, identityVersion: "9a7683f5615e0ce5"))

        await fulfillment(of: [published], timeout: 2)
        let rows = await list(cache)
        XCTAssertEqual(rows.first?.participantRing, ring("cercle-runique"))
    }

    func test_relay_reconnect_revalidatesTheInterlocutors() async throws {
        let socket = MockMessageSocket()
        let cache = try makeCache()
        try await cache.conversations.save([direct("c1", peer: peer)], for: "list")
        let refresher = StubRefresher(revalidated: [talkieDeux(ring: ring("cercle-runique"), version: "2")])
        let published = expectation(description: "didChange")
        let sut = InterlocutorIdentityRelay(repainter: InterlocutorIdentityRepainter(cache: cache, refresher: refresher),
                                            didChange: { published.fulfill() })
        await sut.start(socket: socket, listChanges: Empty().eraseToAnyPublisher())
        await sut.start(socket: socket, listChanges: Empty().eraseToAnyPublisher())

        socket.didReconnect.send(())

        await fulfillment(of: [published], timeout: 2)
        XCTAssertEqual(refresher.revalidatedIds, [[peer]])
    }

    func test_userIdentityUpdatedEvent_decodesTheGatewayPayload() throws {
        let json = #"{"userId":"6af0a27725caf55003c42035","identityVersion":"9a7683f5615e0ce5"}"#
        let event = try JSONDecoder().decode(UserIdentityUpdatedEvent.self, from: Data(json.utf8))
        XCTAssertEqual(event, UserIdentityUpdatedEvent(userId: peer, identityVersion: "9a7683f5615e0ce5"))
        XCTAssertEqual(SocketEvent.userIdentityUpdated.rawValue, "user:identity-updated")
    }
}

private final class StubRefresher: KnownIdentityRefreshing, @unchecked Sendable {
    private let lock = NSLock()
    private let refreshedPerson: KnownPerson?
    private let revalidatedPeople: [KnownPerson]
    private var _refreshedRefs: [IdentityRef] = []
    private var _revalidatedIds: [[String]] = []

    init(refreshed: KnownPerson? = nil, revalidated: [KnownPerson] = []) {
        refreshedPerson = refreshed
        revalidatedPeople = revalidated
    }

    var refreshedRefs: [IdentityRef] { lock.withLock { _refreshedRefs } }
    var revalidatedIds: [[String]] { lock.withLock { _revalidatedIds } }

    func refreshed(_ ref: IdentityRef) async -> KnownPerson? {
        lock.withLock { _refreshedRefs.append(ref) }
        return refreshedPerson
    }

    func revalidated(_ ids: [String]) async -> [KnownPerson] {
        lock.withLock { _revalidatedIds.append(ids) }
        return revalidatedPeople
    }
}
