import XCTest
@testable import Meeshy
import MeeshySDK
import MeeshyUI

/// **La boutique relit l'étagère des packs installés (#23147)** : un pack installé ou retiré depuis la boutique
/// rejoint ou quitte la feuille sans attendre la prochaine ouverture ; un geste refusé ne relit rien.
@MainActor
final class StickerPackShopShelfRefreshTests: XCTestCase {

    private struct Refus: Error {}

    private final class MockShopService: StickerPackServiceProviding, @unchecked Sendable {
        var setInstalledError: Error?
        var installedPacks: [StickerPack] = []
        private(set) var setInstalledCalls: [(Bool, String)] = []

        func catalogue() async throws -> [StickerPack] { [] }
        func installed() async throws -> [StickerPack] { installedPacks }
        func setInstalled(_ installed: Bool, slug: String) async throws -> StickerPack {
            setInstalledCalls.append((installed, slug))
            if let setInstalledError { throw setInstalledError }
            return StickerPack(slug: slug, name: slug, installed: installed, installCount: installed ? 1 : 0)
        }
    }

    @MainActor
    private final class MemoryShopCache: StickerPackCaching {
        func load(account: String) async -> CacheResult<StickerPackSnapshot> { .empty }
        func save(_ snapshot: StickerPackSnapshot, account: String) async {}
    }

    /// L'étagère du compte : `refresh()` publie `served`, l'étagère que la passerelle sert APRÈS le geste.
    @MainActor
    private final class MockInstalledStickerShelf: InstalledStickerShelfProviding {
        var shelf: StickerInstalledShelf?
        var served: StickerInstalledShelf?
        private(set) var refreshCount = 0
        func refresh() async {
            refreshCount += 1
            shelf = served
        }
        func migrateUsage() async {}
    }

    private func pack(_ slug: String, installed: Bool) -> StickerPack {
        StickerPack(slug: slug, name: slug, installed: installed, installCount: 0)
    }

    private func makeStore(_ service: MockShopService) -> StickerPackStore {
        StickerPackStore(service: service, cache: MemoryShopCache(), account: { "u1" })
    }

    // MARK: - Le geste confirmé relit l'étagère

    func test_toggle_installerPuisRetirer_relitLEtagereAChaqueFois() async {
        let service = MockShopService()
        let store = makeStore(service)
        let shelf = MockInstalledStickerShelf()

        service.installedPacks = [pack("chats-mignons", installed: true)]
        await store.toggle(pack("chats-mignons", installed: false), refreshing: shelf)
        XCTAssertEqual(shelf.refreshCount, 1, "installer relit l'étagère")

        service.installedPacks = []
        await store.toggle(pack("chats-mignons", installed: true), refreshing: shelf)
        XCTAssertEqual(shelf.refreshCount, 2, "retirer relit l'étagère")
        XCTAssertEqual(service.setInstalledCalls.map(\.0), [true, false])
    }

    func test_toggle_refuse_neRelitRien() async {
        let service = MockShopService()
        service.setInstalledError = Refus()
        let store = makeStore(service)
        let shelf = MockInstalledStickerShelf()

        await store.toggle(pack("chats-mignons", installed: false), refreshing: shelf)

        XCTAssertTrue(store.state.failed)
        XCTAssertEqual(shelf.refreshCount, 0)
    }

    // MARK: - Le pack retiré quitte la feuille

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

    private func installedShelf(_ names: [String]) throws -> StickerInstalledShelf {
        StickerInstalledShelf(revisions: try names.map { try manifest($0) }, language: "fr", lexicons: [])
    }

    private func revisionShelf(_ shelf: StickerInstalledShelf) -> StickerRevisionShelf {
        StickerRevisionShelf(shelf: shelf, prism: ["fr"], labels: StickerRefLabels(unavailable: "Sticker indisponible"),
                             onPick: { _ in })
    }

    /// Le chemin réel : le geste confirmé relit l'étagère, et la feuille rebâtie sur ce qu'elle sert ne range plus
    /// le pack retiré.
    func test_retirerDepuisLaBoutique_faitQuitterLePackDesCasesDeLaFeuille() async throws {
        let service = MockShopService()
        let store = makeStore(service)
        let shelf = MockInstalledStickerShelf()
        shelf.shelf = try installedShelf(["mee", "chats-mignons"])
        shelf.served = try installedShelf(["mee"])
        let avant = revisionShelf(try XCTUnwrap(shelf.shelf))
        XCTAssertTrue(avant.items.contains { $0.id == "ref:chats-mignons/miaou" })

        await store.toggle(pack("chats-mignons", installed: true), refreshing: shelf)

        let apres = revisionShelf(try XCTUnwrap(shelf.shelf))
        XCTAssertFalse(apres.items.contains { $0.id.hasPrefix("ref:chats-mignons/") })
        XCTAssertFalse(apres.draws("chats-mignons/miaou"))
    }
}
