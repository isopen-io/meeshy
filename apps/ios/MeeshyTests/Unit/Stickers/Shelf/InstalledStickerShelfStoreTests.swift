import XCTest
import Combine
@testable import Meeshy
import MeeshySDK
import MeeshyUI

/// **L'étagère des packs installés : cache d'abord, au compte qui l'a lue (#23147).**
@MainActor
final class InstalledStickerShelfStoreTests: XCTestCase {

    final class MockStickerInstalledRevisionsSync: StickerInstalledRevisionsSyncing, @unchecked Sendable {
        var stored: [StickerPackRevisionKey]?
        var report: StickerInstalledRevisionsReport?
        private(set) var syncCount = 0

        func sync() async throws -> StickerInstalledRevisionsReport {
            syncCount += 1
            guard let report else { throw StickerStoreError.unreachable }
            return report
        }
        func storedRevisions() async -> [StickerPackRevisionKey]? { stored }
        func forget() async {}
    }

    final class MockStickerPackRevisionStore: StickerPackRevisionStoreProviding, @unchecked Sendable {
        var kept: [StickerPackRevisionKey: StickerPackRevision] = [:]
        var remote: [StickerPackRevisionKey: StickerPackRevision] = [:]

        func revision(_ key: StickerPackRevisionKey) async throws -> StickerPackRevision {
            if let revision = kept[key] { return revision }
            guard let revision = remote[key] else { throw StickerStoreError.unreachable }
            kept[key] = revision
            return revision
        }
        func storedRevision(_ key: StickerPackRevisionKey) async -> StickerPackRevision? { kept[key] }
        func hasRevision(_ key: StickerPackRevisionKey) async -> Bool { kept[key] != nil }
    }

    static let vectors: URL = {
        var url = URL(fileURLWithPath: #filePath)
        for _ in 0..<7 { url.deleteLastPathComponent() }
        return url.appendingPathComponent("packages/shared/fixtures/sticker-revision-adapters/sticker-revision-adapters.vectors.json")
    }()

    private func manifest(_ name: String) throws -> StickerPackRevision {
        struct File: Decodable { let manifests: [String: StickerJSONValue] }
        let file = try JSONDecoder().decode(File.self, from: Data(contentsOf: Self.vectors))
        return try XCTUnwrap(StickerPackRevision.read(try XCTUnwrap(file.manifests[name])).revision)
    }

    private func key(_ revision: StickerPackRevision) -> StickerPackRevisionKey {
        StickerPackRevisionKey(slug: revision.pack, rev: revision.rev)!
    }

    @MainActor
    private final class SignedInUser {
        var id: String?
        init(id: String?) { self.id = id }
        nonisolated deinit {}
    }

    private func makeSUT(sync: MockStickerInstalledRevisionsSync, manifests: any StickerPackRevisionStoreProviding,
                         embedded: [StickerPackRevisionKey] = [],
                         user: @escaping @MainActor () -> String?, changes: AnyPublisher<String?, Never>) -> InstalledStickerShelfStore {
        InstalledStickerShelfStore(installed: sync, manifests: manifests, embedded: { embedded }, lexicons: { [] }, language: { "fr" },
                                   usage: StickerUsageStore(defaults: UserDefaults(suiteName: "test.\(UUID().uuidString)")!,
                                                            accountChanges: Just<String?>(nil).eraseToAnyPublisher()),
                                   account: { nil }, currentUserID: user, accountChanges: changes)
    }

    func test_refresh_horsLigne_sertLesPacksGardesSurLAppareil() async throws {
        let mee = try manifest("mee")
        let sync = MockStickerInstalledRevisionsSync()
        sync.stored = [key(mee)]
        let manifests = MockStickerPackRevisionStore()
        manifests.kept = [key(mee): mee]
        let sut = makeSUT(sync: sync, manifests: manifests, user: { "a" }, changes: Just<String?>("a").eraseToAnyPublisher())

        await sut.refresh()

        XCTAssertEqual(sut.shelf?.packs.map(\.slug), ["mee"])
    }

    func test_refresh_unManifesteQuiManquait_rejointLEtagereMemeSur304() async throws {
        let mee = try manifest("mee")
        let chats = try manifest("chats-mignons")
        let sync = MockStickerInstalledRevisionsSync()
        sync.stored = [key(mee), key(chats)]
        sync.report = StickerInstalledRevisionsReport(revisions: [key(mee), key(chats)], changed: false, unavailable: [])
        let manifests = MockStickerPackRevisionStore()
        manifests.kept = [key(mee): mee]
        manifests.remote = [key(chats): chats]
        let sut = makeSUT(sync: sync, manifests: manifests, user: { "a" }, changes: Just<String?>("a").eraseToAnyPublisher())

        await sut.refresh()

        XCTAssertEqual(sut.shelf?.packs.map(\.slug), ["mee", "chats-mignons"])
    }

    func test_changementDeCompte_retireLEtagereDuPrecedent() async throws {
        let chats = try manifest("chats-mignons")
        let sync = MockStickerInstalledRevisionsSync()
        sync.report = StickerInstalledRevisionsReport(revisions: [key(chats)], changed: true, unavailable: [])
        let manifests = MockStickerPackRevisionStore()
        manifests.remote = [key(chats): chats]
        let user = SignedInUser(id: "a")
        let changes = CurrentValueSubject<String?, Never>("a")
        let sut = makeSUT(sync: sync, manifests: manifests, user: { user.id }, changes: changes.eraseToAnyPublisher())
        await sut.refresh()
        XCTAssertEqual(sut.shelf?.packs.map(\.slug), ["chats-mignons"])

        user.id = "b"
        changes.send("b")
        XCTAssertNil(sut.shelf, "l'étagère de A ne se sert pas à B")

        sync.report = StickerInstalledRevisionsReport(revisions: [], changed: false, unavailable: [])
        await sut.refresh()
        XCTAssertEqual(sut.shelf?.packs.map(\.slug), [], "B voit SES packs, même quand sa synchronisation rend 304")
    }

    func test_unPackRetire_quitteLEtagere() async throws {
        let mee = try manifest("mee")
        let chats = try manifest("chats-mignons")
        let sync = MockStickerInstalledRevisionsSync()
        sync.report = StickerInstalledRevisionsReport(revisions: [key(mee), key(chats)], changed: true, unavailable: [])
        let manifests = MockStickerPackRevisionStore()
        manifests.remote = [key(mee): mee, key(chats): chats]
        let sut = makeSUT(sync: sync, manifests: manifests, user: { "a" }, changes: Just<String?>("a").eraseToAnyPublisher())
        await sut.refresh()

        sync.report = StickerInstalledRevisionsReport(revisions: [key(mee)], changed: true, unavailable: [])
        await sut.refresh()

        XCTAssertEqual(sut.shelf?.packs.map(\.slug), ["mee"])
    }

    // MARK: - Premier lancement hors ligne : les packs embarqués (#23734)

    func test_refresh_premierLancementHorsLigne_sertLesPacksEmbarques() async throws {
        let mee = try manifest("mee")
        let chats = try manifest("chats-mignons")
        let sync = MockStickerInstalledRevisionsSync()
        let manifests = MockStickerPackRevisionStore()
        manifests.kept = [key(mee): mee, key(chats): chats]
        let sut = makeSUT(sync: sync, manifests: manifests, embedded: [key(mee), key(chats)],
                          user: { "a" }, changes: Just<String?>("a").eraseToAnyPublisher())

        await sut.refresh()

        XCTAssertEqual(sut.shelf?.packs.map(\.slug), ["mee", "chats-mignons"],
                       "avant toute synchronisation, l'index embarqué fait l'étagère")
    }

    func test_refresh_premiereReponseDuServeur_remplaceLesPacksEmbarques() async throws {
        let mee = try manifest("mee")
        let chats = try manifest("chats-mignons")
        let sync = MockStickerInstalledRevisionsSync()
        let manifests = MockStickerPackRevisionStore()
        manifests.kept = [key(mee): mee, key(chats): chats]
        let sut = makeSUT(sync: sync, manifests: manifests, embedded: [key(mee), key(chats)],
                          user: { "a" }, changes: Just<String?>("a").eraseToAnyPublisher())
        await sut.refresh()

        sync.report = StickerInstalledRevisionsReport(revisions: [key(chats)], changed: true, unavailable: [])
        await sut.refresh()

        XCTAssertEqual(sut.shelf?.packs.map(\.slug), ["chats-mignons"])
    }

    func test_refresh_listeGardeeVide_nEstPasRemplaceeParLesPacksEmbarques() async throws {
        let mee = try manifest("mee")
        let sync = MockStickerInstalledRevisionsSync()
        sync.stored = []
        let manifests = MockStickerPackRevisionStore()
        manifests.kept = [key(mee): mee]
        let sut = makeSUT(sync: sync, manifests: manifests, embedded: [key(mee)],
                          user: { "a" }, changes: Just<String?>("a").eraseToAnyPublisher())

        await sut.refresh()

        XCTAssertEqual(sut.shelf?.packs.map(\.slug), [], "un lecteur qui a tout retiré ne voit rien revenir")
    }

    func test_refresh_magasinVideEtReseauAbsent_rendLesPacksDuCachePreRempliDeLApplication() async throws {
        let prefilled = try XCTUnwrap(StickerPrefilledCache.bundled(), "l'application embarque son cache pré-rempli")
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent("shelf-\(UUID().uuidString)")
        defer { try? FileManager.default.removeItem(at: directory) }
        let store = StickerPackRevisionStore(directory: directory, prefilled: prefilled)
        let sut = makeSUT(sync: MockStickerInstalledRevisionsSync(), manifests: store, embedded: prefilled.revisions,
                          user: { "a" }, changes: Just<String?>("a").eraseToAnyPublisher())

        await sut.refresh()

        XCTAssertFalse(prefilled.revisions.isEmpty)
        XCTAssertEqual(sut.shelf?.packs.map(\.slug), prefilled.revisions.map(\.slug))
    }

    func test_parDefaut_lesPacksEmbarquesSontCeuxDuCachePreRempli() {
        XCTAssertEqual(InstalledStickerShelfStore.bundledRevisions, StickerPrefilledCache.bundled()?.revisions ?? [])
        XCTAssertFalse(InstalledStickerShelfStore.bundledRevisions.isEmpty)
    }
}
