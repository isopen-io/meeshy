import Foundation
import XCTest
@testable import MeeshySDK

/// **La synchronisation des packs installés (#23143, #23147)** : une requête conditionnelle par synchronisation.
/// Rien n'a changé ⇒ 304, et c'est la SEULE requête : aucun octet de manifeste ne repart. Une paire nouvelle ⇒
/// son manifeste, et lui seul, se télécharge.
final class StickerInstalledRevisionsSyncTests: XCTestCase {

    private typealias Stub = StickerStoreStub
    private typealias Reply = StickerStoreStubProtocol.Reply

    private var directories: [URL] = []

    override func tearDown() {
        directories.forEach { try? FileManager.default.removeItem(at: $0) }
        directories = []
        super.tearDown()
    }

    private struct Fixture {
        let host: String
        let directory: URL
        let prefilled: StickerPrefilledCache?

        var installed: String { Stub.installedURL(host) }

        func sync(token: String? = "jeton-de-test", account: String? = "compte-a") -> StickerInstalledRevisionsSync {
            let revisions = StickerPackRevisionStore(
                directory: directory.appendingPathComponent("manifests", isDirectory: true), prefilled: prefilled,
                transport: Stub.transport(), apiBaseURL: { Stub.apiBaseURL(host) }, retry: .immediate)
            return StickerInstalledRevisionsSync(
                file: directory.appendingPathComponent("installed.json"), revisions: revisions,
                transport: Stub.transport(), apiBaseURL: { Stub.apiBaseURL(host) },
                credential: { token }, account: { account }, identity: { [:] }, retry: .immediate)
        }

        func serveManifests(_ keys: [StickerPackRevisionKey]) {
            for key in keys {
                StickerStoreStubProtocol.enqueue([Stub.manifestReply(Stub.manifest(key.slug, rev: key.rev))],
                                                 for: Stub.manifestURL(host, key))
            }
        }

        func manifestHits(_ key: StickerPackRevisionKey) -> Int {
            StickerStoreStubProtocol.hits(Stub.manifestURL(host, key))
        }
    }

    private func makeFixture(prefilled: StickerPrefilledCache? = nil) throws -> Fixture {
        let directory = try Stub.directory()
        directories.append(directory)
        return Fixture(host: Stub.host(), directory: directory, prefilled: prefilled)
    }

    private let mee = StickerStoreStub.key("mee", 1)
    private let meo = StickerStoreStub.key("meo", 2)

    // MARK: - La première fois

    func test_sync_firstTime_readsThePairs_andDownloadsEachManifestOnce() async throws {
        let fixture = try makeFixture()
        StickerStoreStubProtocol.enqueue([Stub.installedReply([mee, meo], etag: "\"v1\"")], for: fixture.installed)
        fixture.serveManifests([mee, meo])

        let report = try await fixture.sync().sync()

        XCTAssertEqual(report, StickerInstalledRevisionsReport(revisions: [mee, meo], changed: true, unavailable: []))
        XCTAssertEqual(fixture.manifestHits(mee), 1)
        XCTAssertEqual(fixture.manifestHits(meo), 1)
        let request = try XCTUnwrap(StickerStoreStubProtocol.requests(to: fixture.installed).first)
        XCTAssertEqual(request.value(forHTTPHeaderField: "Authorization"), "Bearer jeton-de-test")
        XCTAssertNil(request.value(forHTTPHeaderField: "If-None-Match"), "rien à revalider la première fois")
    }

    // MARK: - Rien n'a changé

    func test_sync_unchanged_isOne304_andZeroManifestBytes() async throws {
        let fixture = try makeFixture()
        StickerStoreStubProtocol.enqueue([Stub.installedReply([mee, meo], etag: "\"v1\""), .status(304)],
                                         for: fixture.installed)
        fixture.serveManifests([mee, meo])
        let sync = fixture.sync()
        _ = try await sync.sync()
        let before = StickerStoreStubProtocol.requests(onHost: fixture.host).count

        let report = try await sync.sync()

        XCTAssertEqual(report, StickerInstalledRevisionsReport(revisions: [mee, meo], changed: false, unavailable: []))
        XCTAssertEqual(StickerStoreStubProtocol.requests(onHost: fixture.host).count, before + 1, "une seule requête")
        XCTAssertEqual(StickerStoreStubProtocol.requests(to: fixture.installed).last?
            .value(forHTTPHeaderField: "If-None-Match"), "\"v1\"")
        XCTAssertEqual(fixture.manifestHits(mee), 1, "aucun octet de manifeste ne repart")
        XCTAssertEqual(fixture.manifestHits(meo), 1)
    }

    func test_sync_unchangedAfterARelaunch_isStillOneRequest() async throws {
        let fixture = try makeFixture()
        StickerStoreStubProtocol.enqueue([Stub.installedReply([mee], etag: "\"v1\""), .status(304)],
                                         for: fixture.installed)
        fixture.serveManifests([mee])
        _ = try await fixture.sync().sync()
        let before = StickerStoreStubProtocol.requests(onHost: fixture.host).count

        let relaunched = fixture.sync()
        let stored = await relaunched.storedRevisions()
        let report = try await relaunched.sync()

        XCTAssertEqual(stored, [mee], "la liste gardée se sert avant le réseau")
        XCTAssertEqual(report, StickerInstalledRevisionsReport(revisions: [mee], changed: false, unavailable: []))
        XCTAssertEqual(StickerStoreStubProtocol.requests(onHost: fixture.host).count, before + 1)
    }

    // MARK: - Une version nouvelle

    func test_sync_newRevision_downloadsOnlyItsManifest() async throws {
        let fixture = try makeFixture()
        let meeTwo = Stub.key("mee", 2)
        StickerStoreStubProtocol.enqueue([Stub.installedReply([mee, meo], etag: "\"v1\""),
                                          Stub.installedReply([meeTwo, meo], etag: "\"v2\"")], for: fixture.installed)
        fixture.serveManifests([mee, meo, meeTwo])
        let sync = fixture.sync()
        _ = try await sync.sync()

        let report = try await sync.sync()

        XCTAssertEqual(report, StickerInstalledRevisionsReport(revisions: [meeTwo, meo], changed: true, unavailable: []))
        XCTAssertEqual(fixture.manifestHits(meeTwo), 1)
        XCTAssertEqual(fixture.manifestHits(meo), 1, "une version déjà gardée ne se retélécharge pas")
        let stored = await sync.storedRevisions()
        XCTAssertEqual(stored, [meeTwo, meo])
    }

    func test_sync_sameListServedAgain_isNotAChange() async throws {
        let fixture = try makeFixture()
        StickerStoreStubProtocol.enqueue([Stub.installedReply([mee], etag: "\"v1\""),
                                          Stub.installedReply([mee], etag: "\"v1-bis\"")], for: fixture.installed)
        fixture.serveManifests([mee])
        let sync = fixture.sync()
        _ = try await sync.sync()

        let report = try await sync.sync()

        XCTAssertEqual(report, StickerInstalledRevisionsReport(revisions: [mee], changed: false, unavailable: []))
        XCTAssertEqual(fixture.manifestHits(mee), 1)
    }

    func test_sync_prefilledRevision_isNeverDownloaded() async throws {
        let prefilledDirectory = try Stub.directory()
        directories.append(prefilledDirectory)
        let prefilled = try StickerPrefilledCacheBuilder(directory: prefilledDirectory)
            .manifest(Stub.manifest("mee", rev: 1), as: mee).build()
        let fixture = try makeFixture(prefilled: prefilled)
        StickerStoreStubProtocol.enqueue([Stub.installedReply([mee, meo], etag: "\"v1\"")], for: fixture.installed)
        fixture.serveManifests([meo])

        let report = try await fixture.sync().sync()

        XCTAssertEqual(report.unavailable, [])
        XCTAssertEqual(fixture.manifestHits(mee), 0)
        XCTAssertEqual(fixture.manifestHits(meo), 1)
    }

    // MARK: - Les pannes

    func test_sync_unreachableManifest_isReported_thenFetchedAtTheNextSync() async throws {
        let fixture = try makeFixture()
        StickerStoreStubProtocol.enqueue([Stub.installedReply([mee, meo], etag: "\"v1\""), .status(304)],
                                         for: fixture.installed)
        fixture.serveManifests([mee])
        StickerStoreStubProtocol.enqueue([.status(503), .status(503), .status(503),
                                          Stub.manifestReply(Stub.manifest("meo", rev: 2))],
                                         for: Stub.manifestURL(fixture.host, meo))
        let sync = fixture.sync()

        let first = try await sync.sync()
        let second = try await sync.sync()

        XCTAssertEqual(first.unavailable, [meo])
        XCTAssertEqual(second, StickerInstalledRevisionsReport(revisions: [mee, meo], changed: false, unavailable: []))
        XCTAssertEqual(fixture.manifestHits(meo), 4)
        XCTAssertEqual(fixture.manifestHits(mee), 1)
    }

    func test_sync_unreachable_failsAtTheThirdAttempt() async throws {
        let fixture = try makeFixture()
        StickerStoreStubProtocol.enqueue([.status(503), .offline(), .status(502), Stub.installedReply([mee], etag: "\"v1\"")],
                                         for: fixture.installed)

        await assertStickerStoreError(.unreachable) { try await fixture.sync().sync() }
        XCTAssertEqual(StickerStoreStubProtocol.hits(fixture.installed), 3)
    }

    func test_sync_withoutAnAccount_sendsNothing() async throws {
        let fixture = try makeFixture()

        await assertStickerStoreError(.refused(status: 401)) { try await fixture.sync(token: nil).sync() }
        await assertStickerStoreError(.refused(status: 401)) { try await fixture.sync(account: nil).sync() }
        XCTAssertTrue(StickerStoreStubProtocol.requests(onHost: fixture.host).isEmpty)
    }

    // MARK: - Un compte, une liste

    func test_aListKeptForAnotherAccount_isNeitherServedNorRevalidated() async throws {
        let fixture = try makeFixture()
        StickerStoreStubProtocol.enqueue([Stub.installedReply([mee], etag: "\"compte-a\""),
                                          Stub.installedReply([meo], etag: "\"compte-b\"")], for: fixture.installed)
        fixture.serveManifests([mee, meo])
        _ = try await fixture.sync(account: "compte-a").sync()

        let other = fixture.sync(account: "compte-b")
        let shown = await other.storedRevisions()
        let report = try await other.sync()
        let returning = await fixture.sync(account: "compte-a").storedRevisions()

        XCTAssertNil(shown, "la liste d'un compte ne se montre pas à un autre, même sans forget()")
        XCTAssertNil(StickerStoreStubProtocol.requests(to: fixture.installed).last?
            .value(forHTTPHeaderField: "If-None-Match"), "le validateur d'un compte ne part pas avec un autre")
        XCTAssertEqual(report, StickerInstalledRevisionsReport(revisions: [meo], changed: true, unavailable: []))
        XCTAssertNil(returning, "la liste gardée est désormais celle du compte b")
    }

    func test_sync_refusedByTheGateway_keepsTheStoredList() async throws {
        let fixture = try makeFixture()
        StickerStoreStubProtocol.enqueue([Stub.installedReply([mee], etag: "\"v1\""), .status(401)],
                                         for: fixture.installed)
        fixture.serveManifests([mee])
        let sync = fixture.sync()
        _ = try await sync.sync()

        await assertStickerStoreError(.refused(status: 401)) { try await sync.sync() }
        let stored = await sync.storedRevisions()
        XCTAssertEqual(stored, [mee])
    }

    func test_sync_answerWithoutPairs_isRefused_andKeepsTheStoredList() async throws {
        let fixture = try makeFixture()
        StickerStoreStubProtocol.enqueue([Stub.installedReply([mee], etag: "\"v1\""),
                                          .ok(Data("<html>".utf8), headers: ["ETag": "\"v2\""])],
                                         for: fixture.installed)
        fixture.serveManifests([mee])
        let sync = fixture.sync()
        _ = try await sync.sync()

        await assertStickerStoreError(.corrupt) { try await sync.sync() }
        let stored = await sync.storedRevisions()
        XCTAssertEqual(stored, [mee])
    }

    func test_forget_dropsTheStoredList_andItsValidator() async throws {
        let fixture = try makeFixture()
        StickerStoreStubProtocol.enqueue([Stub.installedReply([mee], etag: "\"v1\""),
                                          Stub.installedReply([meo], etag: "\"v9\"")], for: fixture.installed)
        fixture.serveManifests([mee, meo])
        let sync = fixture.sync()
        _ = try await sync.sync()

        await sync.forget()
        let forgotten = await sync.storedRevisions()
        _ = try await sync.sync()

        XCTAssertNil(forgotten)
        XCTAssertNil(StickerStoreStubProtocol.requests(to: fixture.installed).last?
            .value(forHTTPHeaderField: "If-None-Match"), "un compte qui part n'oriente pas la requête du suivant")
    }

    func test_forget_duringASync_letsTheNextAccountSyncAfresh() async throws {
        let fixture = try makeFixture()
        var slow = Stub.installedReply([mee], etag: "\"compte-a\"")
        slow.delay = 0.8
        StickerStoreStubProtocol.enqueue([slow, Stub.installedReply([meo], etag: "\"compte-b\"")],
                                         for: fixture.installed)
        fixture.serveManifests([mee, meo])
        let sync = fixture.sync()

        async let departing = sync.sync()
        try await waitUntil { StickerStoreStubProtocol.hits(fixture.installed) == 1 }
        await sync.forget()
        let next = try await sync.sync()
        _ = try? await departing

        XCTAssertEqual(next.revisions, [meo], "le compte suivant ne reçoit pas la liste du compte parti")
        let stored = await sync.storedRevisions()
        XCTAssertEqual(stored, [meo])
    }

    func test_forget_duringTheManifestDownloads_endsTheDepartingSyncWithoutItsList() async throws {
        let fixture = try makeFixture()
        StickerStoreStubProtocol.enqueue([Stub.installedReply([mee], etag: "\"compte-a\"")], for: fixture.installed)
        var slow = Stub.manifestReply(Stub.manifest("mee", rev: 1))
        slow.delay = 0.8
        StickerStoreStubProtocol.enqueue([slow], for: Stub.manifestURL(fixture.host, mee))
        let sync = fixture.sync()

        let departing = Task { try await sync.sync() }
        try await waitUntil { fixture.manifestHits(self.mee) == 1 }
        await sync.forget()
        let outcome = await departing.result

        XCTAssertThrowsError(try outcome.get(), "le compte parti ne reçoit pas sa liste") { error in
            XCTAssertTrue(error is CancellationError, "\(error)")
        }
        let stored = await sync.storedRevisions()
        XCTAssertNil(stored)
    }

    private func waitUntil(_ condition: @escaping () -> Bool) async throws {
        for _ in 0..<200 where !condition() {
            try await Task.sleep(for: .milliseconds(10))
        }
        XCTAssertTrue(condition())
    }
}
