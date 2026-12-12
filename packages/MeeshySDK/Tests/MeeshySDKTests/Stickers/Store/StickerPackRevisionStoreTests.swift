import Foundation
import XCTest
@testable import MeeshySDK

/// **Les manifestes des versions de pack (#23143, #23147)** : une version est immuable, donc son manifeste se
/// télécharge une fois, se juge, et se garde pour toujours. Un manifeste que le juge refuse, ou qui nomme une
/// autre version, ne se garde jamais.
final class StickerPackRevisionStoreTests: XCTestCase {

    private typealias Stub = StickerStoreStub
    private typealias Reply = StickerStoreStubProtocol.Reply

    private var directories: [URL] = []

    override func tearDown() {
        directories.forEach { try? FileManager.default.removeItem(at: $0) }
        directories = []
        super.tearDown()
    }

    private func makeDirectory() throws -> URL {
        let url = try Stub.directory()
        directories.append(url)
        return url
    }

    private func makeStore(host: String, directory: URL,
                           prefilled: StickerPrefilledCache? = nil) -> StickerPackRevisionStore {
        StickerPackRevisionStore(directory: directory, prefilled: prefilled, transport: Stub.transport(),
                                 apiBaseURL: { Stub.apiBaseURL(host) }, retry: .immediate)
    }

    // MARK: - Une fois pour toutes

    func test_revision_downloadsOnce_thenServesForever_evenOffline() async throws {
        let host = Stub.host()
        let directory = try makeDirectory()
        let key = Stub.key("mee", 1)
        let bytes = Stub.manifest("mee", rev: 1)
        StickerStoreStubProtocol.enqueue([Stub.manifestReply(bytes)], for: Stub.manifestURL(host, key))
        let store = makeStore(host: host, directory: directory)

        let first = try await store.revision(key)
        let second = try await store.revision(key)
        let reopened = makeStore(host: host, directory: directory)
        let offline = try await reopened.revision(key)

        XCTAssertEqual(first.pack, "mee")
        XCTAssertEqual(first.rev, 1)
        XCTAssertEqual(first.items.count, 3)
        XCTAssertEqual(second, first)
        XCTAssertEqual(offline, first, "le manifeste gardé se relit sans réseau")
        XCTAssertEqual(StickerStoreStubProtocol.hits(Stub.manifestURL(host, key)), 1)
        let request = try XCTUnwrap(StickerStoreStubProtocol.requests(to: Stub.manifestURL(host, key)).first)
        XCTAssertNil(request.value(forHTTPHeaderField: "Authorization"), "un manifeste public ne dit pas qui le lit")
    }

    func test_revision_concurrentDemands_shareOneDownload() async throws {
        let host = Stub.host()
        let key = Stub.key("meo", 3)
        var reply = Stub.manifestReply(Stub.manifest("meo", rev: 3))
        reply.delay = 0.3
        StickerStoreStubProtocol.enqueue([reply, reply], for: Stub.manifestURL(host, key))
        let store = makeStore(host: host, directory: try makeDirectory())

        async let one = store.revision(key)
        async let two = store.revision(key)
        let served = try await [one, two]

        XCTAssertEqual(served[0], served[1])
        XCTAssertEqual(StickerStoreStubProtocol.hits(Stub.manifestURL(host, key)), 1)
    }

    // MARK: - L'empreinte d'un manifeste (#23431)

    func test_manifest_carriesTheDigestOfItsBytes_downloadedThenKept() async throws {
        let host = Stub.host()
        let directory = try makeDirectory()
        let key = Stub.key("mee", 4)
        let bytes = Stub.manifest("mee", rev: 4)
        StickerStoreStubProtocol.enqueue([Stub.manifestReply(bytes)], for: Stub.manifestURL(host, key))
        let store = makeStore(host: host, directory: directory)

        let unknown = await store.storedManifest(key)
        let downloaded = try await store.manifest(key)
        let reopened = await makeStore(host: host, directory: directory).storedManifest(key)

        XCTAssertNil(unknown, "aucun réseau pour un manifeste qui n'est pas sur l'appareil")
        XCTAssertEqual(downloaded.digest, Stub.sha256(bytes))
        XCTAssertEqual(downloaded.revision.rev, 4)
        XCTAssertEqual(reopened?.digest, Stub.sha256(bytes), "l'empreinte se relit depuis le disque, sans réseau")
        XCTAssertEqual(StickerStoreStubProtocol.hits(Stub.manifestURL(host, key)), 1)
    }

    // MARK: - Ce qui ne se garde jamais

    func test_revision_refusedByTheJudge_isNeverKept() async throws {
        let host = Stub.host()
        let directory = try makeDirectory()
        let key = Stub.key("mee", 1)
        let malformed = Data(#"{"pack":"mee","rev":1,"items":[]}"#.utf8)
        StickerStoreStubProtocol.enqueue([Stub.manifestReply(malformed), Stub.manifestReply(malformed)],
                                         for: Stub.manifestURL(host, key))
        let store = makeStore(host: host, directory: directory)

        await assertStickerStoreError(.corrupt) { try await store.revision(key) }
        await assertStickerStoreError(.corrupt) { try await store.revision(key) }

        let hasRevision = await store.hasRevision(key)
        XCTAssertFalse(hasRevision)
        XCTAssertEqual(StickerStoreStubProtocol.hits(Stub.manifestURL(host, key)), 2)
    }

    func test_revision_manifestOfAnotherRevision_isRefused() async throws {
        let host = Stub.host()
        let key = Stub.key("mee", 1)
        StickerStoreStubProtocol.enqueue([Stub.manifestReply(Stub.manifest("mee", rev: 2))],
                                         for: Stub.manifestURL(host, key))
        let store = makeStore(host: host, directory: try makeDirectory())

        await assertStickerStoreError(.corrupt) { try await store.revision(key) }
        let hasRevision = await store.hasRevision(key)
        XCTAssertFalse(hasRevision)
    }

    func test_revision_bytesThatContradictTheirETag_areRefused() async throws {
        let host = Stub.host()
        let key = Stub.key("mee", 1)
        let bytes = Stub.manifest("mee", rev: 1)
        let lying = Reply.ok(bytes, headers: ["ETag": "\"\(Stub.sha256(Data("autre".utf8)))\""])
        StickerStoreStubProtocol.enqueue([lying], for: Stub.manifestURL(host, key))
        let store = makeStore(host: host, directory: try makeDirectory())

        await assertStickerStoreError(.corrupt) { try await store.revision(key) }
    }

    func test_revision_weakenedETag_ofTheSameBytes_isAccepted() async throws {
        let host = Stub.host()
        let key = Stub.key("mee", 1)
        let bytes = Stub.manifest("mee", rev: 1)
        StickerStoreStubProtocol.enqueue([.ok(bytes, headers: ["ETag": "W/\"\(Stub.sha256(bytes))\""])],
                                         for: Stub.manifestURL(host, key))
        let store = makeStore(host: host, directory: try makeDirectory())

        let revision = try await store.revision(key)
        XCTAssertEqual(revision.rev, 1)
    }

    // MARK: - Les refus et les pannes

    func test_revision_unknownRevision_isRefusedAtTheFirstAnswer() async throws {
        let host = Stub.host()
        let key = Stub.key("mee", 9)
        StickerStoreStubProtocol.enqueue([.status(404), .status(404)], for: Stub.manifestURL(host, key))
        let store = makeStore(host: host, directory: try makeDirectory())

        await assertStickerStoreError(.refused(status: 404)) { try await store.revision(key) }
        XCTAssertEqual(StickerStoreStubProtocol.hits(Stub.manifestURL(host, key)), 1)
    }

    func test_revision_unreachablePack_failsAtTheThirdAttempt() async throws {
        let host = Stub.host()
        let key = Stub.key("meo", 1)
        let bytes = Stub.manifest("meo", rev: 1)
        StickerStoreStubProtocol.enqueue([.offline(), .status(503), .status(500), Stub.manifestReply(bytes)],
                                         for: Stub.manifestURL(host, key))
        let store = makeStore(host: host, directory: try makeDirectory())

        await assertStickerStoreError(.unreachable) { try await store.revision(key) }
        XCTAssertEqual(StickerStoreStubProtocol.hits(Stub.manifestURL(host, key)), 3)
    }

    // MARK: - Ce que l'appareil croit porter

    func test_storedFileTheJudgeRefuses_isErased_andNoLongerCounts() async throws {
        let host = Stub.host()
        let directory = try makeDirectory()
        let key = Stub.key("mee", 1)
        try Data("{\"pack\":\"mee\"".utf8).write(to: directory.appendingPathComponent("mee@1.json"))
        let store = makeStore(host: host, directory: directory)

        let before = await store.hasRevision(key)
        let stored = await store.storedRevision(key)
        let after = await store.hasRevision(key)

        XCTAssertTrue(before)
        XCTAssertNil(stored)
        XCTAssertFalse(after, "un fichier refusé s'efface : la synchronisation le redemandera")
    }

    func test_memory_keepsTheMostRecentManifests_underItsByteBudget() async throws {
        let host = Stub.host()
        let keys = [Stub.key("mee", 1), Stub.key("meo", 1), Stub.key("duo", 1)]
        let manifests = keys.map { Stub.manifest($0.slug, rev: $0.rev) }
        zip(keys, manifests).forEach { key, bytes in
            StickerStoreStubProtocol.enqueue([Stub.manifestReply(bytes)], for: Stub.manifestURL(host, key))
        }
        let budget = manifests[1].count + manifests[2].count
        let store = StickerPackRevisionStore(directory: try makeDirectory(), prefilled: nil, transport: Stub.transport(),
                                             apiBaseURL: { Stub.apiBaseURL(host) }, retry: .immediate,
                                             memoryBudget: budget)

        for key in keys { _ = try await store.revision(key) }
        let resident = await store.resident

        XCTAssertEqual(resident.keys, [keys[1], keys[2]], "le moins récemment lu quitte la mémoire")
        XCTAssertLessThanOrEqual(resident.bytes, budget)
    }

    // MARK: - Le cache pré-rempli

    func test_revision_prefilled_isServedWithoutNetwork() async throws {
        let host = Stub.host()
        let key = Stub.key("mee", 1)
        let prefilled = try StickerPrefilledCacheBuilder(directory: makeDirectory())
            .manifest(Stub.manifest("mee", rev: 1), as: key).build()
        let store = makeStore(host: host, directory: try makeDirectory(), prefilled: prefilled)

        let hasRevision = await store.hasRevision(key)
        let revision = try await store.revision(key)

        XCTAssertTrue(hasRevision)
        XCTAssertEqual(revision.pack, "mee")
        XCTAssertTrue(StickerStoreStubProtocol.requests(onHost: host).isEmpty)
    }

    func test_hasRevision_prefilledIndexCitingAMissingFile_isNotPresent() async throws {
        let host = Stub.host()
        let key = Stub.key("mee", 1)
        let prefilled = try StickerPrefilledCacheBuilder(directory: makeDirectory())
            .rawIndex(Data(#"{"revisions":[{"slug":"mee","rev":1}]}"#.utf8)).build()
        let store = makeStore(host: host, directory: try makeDirectory(), prefilled: prefilled)

        let hasRevision = await store.hasRevision(key)

        XCTAssertEqual(prefilled.revisions, [key])
        XCTAssertFalse(hasRevision, "un index qui cite un fichier absent ne dispense pas de le télécharger")
    }

    func test_revision_prefilledFileTheIndexDoesNotList_isNotRead() async throws {
        let host = Stub.host()
        let key = Stub.key("mee", 1)
        let bytes = Stub.manifest("mee", rev: 1)
        let prefilled = try StickerPrefilledCacheBuilder(directory: makeDirectory())
            .manifest(bytes, as: key, listed: false).build()
        StickerStoreStubProtocol.enqueue([Stub.manifestReply(bytes)], for: Stub.manifestURL(host, key))
        let store = makeStore(host: host, directory: try makeDirectory(), prefilled: prefilled)

        let hasRevision = await store.hasRevision(key)
        _ = try await store.revision(key)

        XCTAssertFalse(hasRevision)
        XCTAssertEqual(StickerStoreStubProtocol.hits(Stub.manifestURL(host, key)), 1)
    }

    func test_revision_prefilledManifestOfAnotherRevision_isDownloadedInstead() async throws {
        let host = Stub.host()
        let key = Stub.key("mee", 1)
        let prefilled = try StickerPrefilledCacheBuilder(directory: makeDirectory())
            .manifest(Stub.manifest("mee", rev: 2), as: key).build()
        StickerStoreStubProtocol.enqueue([Stub.manifestReply(Stub.manifest("mee", rev: 1))],
                                         for: Stub.manifestURL(host, key))
        let store = makeStore(host: host, directory: try makeDirectory(), prefilled: prefilled)

        let revision = try await store.revision(key)

        XCTAssertEqual(revision.rev, 1)
        XCTAssertEqual(StickerStoreStubProtocol.hits(Stub.manifestURL(host, key)), 1)
    }
}
