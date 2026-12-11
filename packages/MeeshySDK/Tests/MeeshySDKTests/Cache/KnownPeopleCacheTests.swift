import GRDB
import XCTest
@testable import MeeshySDK

final class KnownPeopleCacheTests: XCTestCase {

    private func makeSUT(capacity: Int = 100, file: URL? = nil, encryption: (any DatabaseEncryptionProviding)? = nil) -> KnownPeopleCache {
        let cache = KnownPeopleCache(fileURL: file, encryption: encryption, capacity: capacity)
        cache.waitUntilRestored()
        return cache
    }

    /// Un chiffrement réversible et reconnaissable : ce qui est écrit ne contient jamais le clair.
    private struct ReversedBytes: DatabaseEncryptionProviding {
        func encrypt(_ plaintext: Data) -> Data? { Data(plaintext.reversed()) }
        func decrypt(_ ciphertext: Data) -> Data? { Data(ciphertext.reversed()) }
    }

    private struct FailingEncryption: DatabaseEncryptionProviding {
        func encrypt(_ plaintext: Data) -> Data? { nil }
        func decrypt(_ ciphertext: Data) -> Data? { nil }
    }

    private func tempFile() -> URL {
        FileManager.default.temporaryDirectory.appendingPathComponent("known-people-\(UUID().uuidString).json")
    }

    private func ring(_ item: String) -> ServedProfileDecorItem {
        ServedProfileDecorItem(pack: "meeshy-rings", item: item, origin: .builtin)
    }

    private func person(_ id: String, name: String? = nil, avatar: String? = nil, ring: ServedProfileDecorItem? = nil) -> KnownPerson {
        KnownPerson(id: id, name: name, username: nil, avatarURL: avatar, ring: ring)
    }

    func test_ring_personSeenWithARing_returnsIt() {
        let sut = makeSUT()
        sut.remember([person("u1", name: "Alice", ring: ring("aurora"))])
        XCTAssertEqual(sut.ring(for: "u1"), ring("aurora"))
    }

    func test_ring_unknownPerson_returnsNil() {
        XCTAssertNil(makeSUT().ring(for: "nobody"))
    }

    func test_ringServed_servedRing_winsOverTheKnownOne() {
        let sut = makeSUT()
        sut.remember([person("u1", ring: ring("aurora"))])
        XCTAssertEqual(sut.ring(for: "u1", served: ring("ember")), ring("ember"))
    }

    func test_ringServed_nothingServed_fallsBackOnTheKnownOne() {
        let sut = makeSUT()
        sut.remember([person("u1", ring: ring("aurora"))])
        XCTAssertEqual(sut.ring(for: "u1", served: nil), ring("aurora"))
    }

    func test_remember_laterObservationWithoutRing_keepsTheKnownRing() {
        let sut = makeSUT()
        sut.remember([person("u1", ring: ring("aurora"))])
        sut.remember([person("u1", ring: nil)])
        XCTAssertEqual(sut.ring(for: "u1"), ring("aurora"), "un modèle sans contour ne dit pas qu'il a été retiré")
    }

    func test_remember_laterObservationWithAnotherRing_replacesIt() {
        let sut = makeSUT()
        sut.remember([person("u1", ring: ring("aurora"))])
        sut.remember([person("u1", ring: ring("ember"))])
        XCTAssertEqual(sut.ring(for: "u1"), ring("ember"))
    }

    func test_remember_laterObservationWithoutName_keepsTheKnownName() {
        let sut = makeSUT()
        sut.remember([person("u1", name: "Alice", avatar: "a.jpg")])
        sut.remember([person("u1", name: nil, avatar: nil, ring: ring("aurora"))])
        let known = sut.person(for: "u1")
        XCTAssertEqual(known?.name, "Alice")
        XCTAssertEqual(known?.avatarURL, "a.jpg")
        XCTAssertEqual(known?.ring, ring("aurora"))
    }

    func test_remember_emptyIdentifier_isIgnored() {
        let sut = makeSUT()
        sut.remember([person("", ring: ring("aurora"))])
        XCTAssertNil(sut.person(for: ""))
    }

    func test_remember_overCapacity_evictsTheLeastRecentlySeen() {
        let sut = makeSUT(capacity: 2)
        sut.remember([person("u1"), person("u2")])
        sut.remember([person("u1", name: "seen again")])
        sut.remember([person("u3")])
        XCTAssertNotNil(sut.person(for: "u1"))
        XCTAssertNil(sut.person(for: "u2"))
        XCTAssertNotNil(sut.person(for: "u3"))
    }

    func test_flush_thenNewCacheOnSameFile_servesTheRingAtColdStart() {
        let file = tempFile()
        defer { try? FileManager.default.removeItem(at: file) }
        let first = makeSUT(file: file)
        first.remember([person("u1", name: "Alice", ring: ring("aurora"))])
        first.flush()
        let reopened = makeSUT(file: file)
        XCTAssertEqual(reopened.ring(for: "u1"), ring("aurora"))
        XCTAssertEqual(reopened.person(for: "u1")?.name, "Alice")
    }

    func test_clear_forgetsEveryoneAndRemovesTheFile() {
        let file = tempFile()
        let sut = makeSUT(file: file)
        sut.remember([person("u1", ring: ring("aurora"))])
        sut.flush()
        sut.clear()
        XCTAssertNil(sut.ring(for: "u1"))
        XCTAssertFalse(FileManager.default.fileExists(atPath: file.path))
        XCTAssertNil(makeSUT(file: file).ring(for: "u1"))
    }

    func test_flush_withEncryption_neverWritesThePlainNameAndReadsItBack() throws {
        let file = tempFile()
        defer { try? FileManager.default.removeItem(at: file) }
        let first = makeSUT(file: file, encryption: ReversedBytes())
        first.remember([person("u1", name: "Alice", ring: ring("aurora"))])
        first.flush()
        let written = try Data(contentsOf: file)
        XCTAssertNil(String(data: written, encoding: .utf8)?.range(of: "Alice"))
        XCTAssertEqual(try file.resourceValues(forKeys: [.isExcludedFromBackupKey]).isExcludedFromBackup, true)
        XCTAssertEqual(makeSUT(file: file, encryption: ReversedBytes()).person(for: "u1")?.name, "Alice")
    }

    func test_flush_encryptionFails_writesNothing() {
        let file = tempFile()
        defer { try? FileManager.default.removeItem(at: file) }
        let sut = makeSUT(file: file, encryption: FailingEncryption())
        sut.remember([person("u1", name: "Alice")])
        sut.flush()
        XCTAssertFalse(FileManager.default.fileExists(atPath: file.path))
    }

    func test_restore_personLearnedBeforeTheDiskIsRead_keepsTheFreshObservation() {
        let file = tempFile()
        defer { try? FileManager.default.removeItem(at: file) }
        let first = makeSUT(file: file)
        first.remember([person("u1", name: "Old", ring: ring("aurora"))])
        first.flush()
        let reopened = KnownPeopleCache(fileURL: file, capacity: 100)
        reopened.remember([person("u1", name: "New", ring: ring("ember"))])
        reopened.waitUntilRestored()
        XCTAssertEqual(reopened.person(for: "u1")?.name, "New")
        XCTAssertEqual(reopened.ring(for: "u1"), ring("ember"))
    }

    func test_unreadableFile_startsEmpty() throws {
        let file = tempFile()
        defer { try? FileManager.default.removeItem(at: file) }
        try Data("not json".utf8).write(to: file)
        XCTAssertNil(makeSUT(file: file).person(for: "u1"))
    }

    // MARK: - Les charges qui portent des personnes

    func test_knownPeople_messageFromAnAccount_carriesItsAuthorAndRing() {
        let message = MeeshyMessage(conversationId: "c1", senderId: "p1", content: "hi",
                                    senderName: "Alice", senderUsername: "alice", senderUserId: "u1")
        var ringed = message
        ringed.senderRing = ring("aurora")
        XCTAssertEqual(ringed.knownPeople, [KnownPerson(id: "u1", name: "Alice", username: "alice", avatarURL: nil, ring: ring("aurora"))])
    }

    func test_knownPeople_anonymousMessage_carriesNobody() {
        var message = MeeshyMessage(conversationId: "c1", senderId: "p1", content: "hi", senderUserId: "u1")
        message.senderIsAnonymous = true
        XCTAssertEqual(message.knownPeople, [])
    }

    func test_knownPeople_storyGroup_carriesItsAuthorRing() {
        let group = StoryGroup(id: "u2", username: "bob", avatarColor: "#000000", stories: [], authorRing: ring("ember"))
        XCTAssertEqual(group.knownPeople.first?.ring, ring("ember"))
        XCTAssertEqual(group.knownPeople.first?.id, "u2")
    }

    func test_remember_carriers_feedsTheTable() {
        let sut = makeSUT()
        var post = FeedPost(author: "Carol", authorId: "u3", content: "post")
        post.authorRing = ring("tide")
        sut.remember([post])
        XCTAssertEqual(sut.ring(for: "u3"), ring("tide"))
        XCTAssertEqual(sut.person(for: "u3")?.name, "Carol")
    }

    // MARK: - Le crochet des magasins

    private func storeFeeding(_ sut: KnownPeopleCache) throws -> GRDBCacheStore<String, FeedPost> {
        let db = try DatabaseQueue(configuration: Configuration())
        try AppDatabase.runMigrations(on: db)
        let policy = CachePolicy(ttl: 3_600, staleTTL: 300, maxItemCount: nil, storageLocation: .grdb)
        return GRDBCacheStore(policy: policy, db: db, onSave: { sut.remember($0) })
    }

    private func post(ring item: String) -> FeedPost {
        var post = FeedPost(author: "Carol", authorId: "u3", content: "post")
        post.authorRing = ring(item)
        return post
    }

    func test_storeSave_feedsThePeopleItCarries() async throws {
        let sut = makeSUT()
        let store = try storeFeeding(sut)
        try await store.save([post(ring: "tide")], for: "feed")
        XCTAssertEqual(sut.ring(for: "u3"), ring("tide"))
    }

    func test_storeSaveAsStale_feedsThePeopleItCarries() async throws {
        let sut = makeSUT()
        let store = try storeFeeding(sut)
        try await store.saveAsStale([post(ring: "tide")], for: "feed")
        XCTAssertEqual(sut.ring(for: "u3"), ring("tide"))
    }

    func test_storeLocalMutation_feedsNothing() async throws {
        let sut = makeSUT()
        let store = try storeFeeding(sut)
        try await store.savePreservingFreshness([post(ring: "tide")], for: "feed")
        XCTAssertNil(sut.person(for: "u3"), "une mutation locale réécrit d'anciennes données, elle n'apprend rien")
    }
}
