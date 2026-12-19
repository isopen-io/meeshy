import XCTest
import MeeshyUI
@testable import MeeshySDK
@testable import Meeshy

/// **#23737 — un pack de stickers ne se télécharge qu'au geste.**
///
/// La feuille n'offre que les stickers des packs INSTALLÉS ; la recherche montre d'abord les siens, puis le contenu
/// des packs qu'on peut ajouter, rangé sous leur nom clair. Un pack que la vitrine ne sert pas (archivé, payant, à
/// débloquer) n'est jamais offert.
@MainActor
final class StickerPackReachTests: XCTestCase {

    // MARK: - Le catalogue de l'épreuve

    private static let kawaiiChat = StickerCatalogueEntry(
        id: "kawaii.chat", pack: "meeshy-kawaii", title: "Chat", mood: "joie", category: "animaux", keywords: ["chat"])
    private static let geekChat = StickerCatalogueEntry(
        id: "geek.chat", pack: "meeshy-geek", title: "Chat geek", mood: "joie", category: "geek", keywords: ["chat"])
    /// Une humeur à lui (#23959) : quatre stickers sur cinq portent « chat » sous « joie », si bien que « chat » trahit
    /// cette humeur (`StickerSearchIndex.moodEvidenceShare`) et ferait sortir « Bravo » sous la même humeur.
    private static let geekBravo = StickerCatalogueEntry(
        id: "geek.bravo", pack: "meeshy-geek", title: "Bravo", mood: "fierte", category: "geek", keywords: ["bravo"])
    private static let archiveChat = StickerCatalogueEntry(
        id: "v1.chat", pack: "meeshy-v1", title: "Vieux chat", mood: "joie", category: "archive", keywords: ["chat"])
    private static let droleChat = StickerCatalogueEntry(
        id: "droles.chat", pack: "meeshy-droles", title: "Chat drôle", mood: "joie", category: "drole", keywords: ["chat"])

    private static let stickers = [kawaiiChat, geekChat, geekBravo, archiveChat, droleChat]

    private static func source() throws -> StickerCatalogueSource {
        let rows = stickers.reduce(into: [String: [String: [Any]]]()) { rows, entry in
            let parts = entry.id.split(separator: ".").map(String.init)
            rows[parts[0], default: [:]][parts[1]] = ["abcdef12", 0, "0123456789abcdef"]
        }
        let films: [String: Any] = ["version": 1, "fps": 30, "films": rows]
        let filmIndex = try XCTUnwrap(StickerFilmIndex(data: try JSONSerialization.data(withJSONObject: films)))
        let index = StickerSearchIndex(core: StickerCatalogueCore(moods: ["joie", "fierte"], stickers: stickers),
                                       documents: [StickerCatalogueLanguageDocument(lang: "fr")])
        return StickerCatalogueSource(index: index, films: filmIndex, language: "fr", mee: { _ in nil })
    }

    /// La vitrine : Geek installé, Kawaii et Drôles à ajouter, l'archive jamais servie.
    private static let shop: [ShopPack] = [
        ShopPack(slug: "meeshy-geek", name: "Geek", installed: true),
        ShopPack(slug: "meeshy-kawaii", name: "Kawaii", installed: false,
                 names: ["fr": PackLocalizedName(name: "Kawaii tout doux"), "en": PackLocalizedName(name: "Soft kawaii")]),
        ShopPack(slug: "meeshy-droles", name: "Drôles", installed: false),
    ]

    private static func reach(_ packs: [ShopPack] = shop, language: String = "fr") -> StickerPackReach {
        StickerPackReach.of([PackShopSection(domain: .sticker, packs: packs)], language: language)
    }

    // MARK: - Ce que la vitrine dit

    func test_of_installedPacks_areTheInstalledOnesOfTheStickerSection() {
        XCTAssertEqual(Self.reach().installed, ["meeshy-geek"])
    }

    func test_of_addablePacks_carryTheirNameInTheReadersLanguage() {
        let reach = Self.reach(language: "en-US")
        XCTAssertEqual(reach.addable["meeshy-kawaii"], "Soft kawaii")
        XCTAssertEqual(reach.addable["meeshy-droles"], "Drôles")
    }

    func test_of_aPaidOrLockedPack_isNeverAddable() {
        let packs = [ShopPack(slug: "meeshy-kawaii", name: "Kawaii", installed: false, price: 50, owned: false)]
        XCTAssertTrue(Self.reach(packs).addable.isEmpty)
    }

    func test_of_aShopNeverRead_reachesNothing() {
        let reach = StickerPackReach.of(nil, language: "fr")
        XCTAssertTrue(reach.installed.isEmpty)
        XCTAssertTrue(reach.addable.isEmpty)
    }

    func test_of_otherDomains_doNotCount() {
        let frames = PackShopSection(domain: .gloryFrame, packs: [ShopPack(slug: "meeshy-kawaii", name: "K", installed: true)])
        XCTAssertTrue(StickerPackReach.of([frames], language: "fr").installed.isEmpty)
    }

    // MARK: - Ce que la feuille offre

    func test_reaching_offersOnlyTheInstalledPacks() throws {
        let served = try Self.source().reaching(Self.reach())
        XCTAssertEqual(served.offered.map(\.id), ["geek.chat", "geek.bravo"])
        XCTAssertEqual(served.packs.map(\.slug), ["meeshy-geek"])
    }

    func test_reaching_aShopNeverRead_offersNothingToDownload() throws {
        let served = try Self.source().reaching(StickerPackReach.of(nil, language: "fr"))
        XCTAssertTrue(served.offered.isEmpty)
    }

    func test_reaching_installingAPackLater_offersItWithoutRereadingTheCatalogue() throws {
        let packs = Self.shop.map { pack in
            pack.slug == "meeshy-kawaii" ? ShopPack(slug: pack.slug, name: pack.name, installed: true) : pack
        }
        let served = try Self.source().reaching(Self.reach()).reaching(Self.reach(packs))
        XCTAssertEqual(Set(served.offered.map(\.pack)), ["meeshy-geek", "meeshy-kawaii"])
    }

    // MARK: - Ce que la recherche montre

    func test_hits_findOnlyTheStickersOfInstalledPacks() throws {
        let served = try Self.source().reaching(Self.reach())
        XCTAssertEqual(served.hits(for: "chat"), [StickerShelfItem.catalogue(Self.geekChat).id])
    }

    func test_elsewhere_showsTheAddablePacksContent_underTheirClearName() throws {
        let served = try Self.source().reaching(Self.reach())
        let found = served.elsewhere(for: "chat")
        XCTAssertEqual(found.map(\.name), ["Kawaii tout doux", "Drôles"])
        XCTAssertEqual(found.map { $0.entries.map(\.id) }, [["kawaii.chat"], ["droles.chat"]])
    }

    func test_elsewhere_neverOffersAPackTheShopDoesNotServe() throws {
        let served = try Self.source().reaching(Self.reach())
        XCTAssertFalse(served.elsewhere(for: "chat").flatMap(\.entries).contains { $0.pack == "meeshy-v1" })
    }

    func test_elsewhere_isEmptyWithoutAReach_orForABlankQuery() throws {
        XCTAssertTrue(try Self.source().elsewhere(for: "chat").isEmpty)
        XCTAssertTrue(try Self.source().reaching(Self.reach()).elsewhere(for: "  ").isEmpty)
    }

    // MARK: - Ce que l'usage fait

    func test_packToAdopt_isThePackOfAStickerFromAnAddablePack() throws {
        let served = try Self.source().reaching(Self.reach())
        XCTAssertEqual(served.packToAdopt(for: Self.kawaiiChat), "meeshy-kawaii")
        XCTAssertNil(served.packToAdopt(for: Self.geekChat))
        XCTAssertNil(served.packToAdopt(for: Self.archiveChat))
    }

    func test_adopt_aStickerOfAnAddablePack_installsItsPackOnce() async throws {
        let service = StickerShopServiceDouble(response: PackShopResponse(
            sections: [PackShopSection(domain: .sticker, packs: Self.shop)]))
        let shop = PackShopStore.double(service)
        let shelf = StickerShelfRefreshCounter()
        let catalogue = ComposerStickerCatalogue(read: { try? Self.source() }, readInstants: { nil },
                                                 shop: shop, installedShelf: shelf)
        await catalogue.refresh()

        await catalogue.adopt(Self.kawaiiChat)
        await catalogue.adopt(Self.geekChat)

        XCTAssertEqual(service.installs, ["meeshy-kawaii"])
        XCTAssertEqual(shelf.refreshes, 1)
        XCTAssertTrue(catalogue.source?.offered.contains(Self.kawaiiChat) == true)
    }
}

// MARK: - Les doubles (partagés par les suites du catalogue de stickers)

final class StickerShopServiceDouble: PackShopProviding, @unchecked Sendable {
    let response: PackShopResponse
    private(set) var installs: [String] = []

    init(response: PackShopResponse) { self.response = response }

    /// Une vitrine où ces packs sont installés.
    static func installing(_ slugs: [String]) -> StickerShopServiceDouble {
        StickerShopServiceDouble(response: PackShopResponse(sections: [PackShopSection(
            domain: .sticker, packs: slugs.map { ShopPack(slug: $0, name: $0, installed: true) })]))
    }

    func shop(domains: [PackDomain]?) async throws -> PackShopResponse { response }

    func setInstalled(_ installed: Bool, domain: PackDomain, slug: String) async throws -> ShopPack {
        installs.append(slug)
        return ShopPack(slug: slug, name: slug, installed: installed)
    }

    func purchase(domain: PackDomain, slug: String, requestId: String) async throws -> PackPurchaseResponse {
        throw URLError(.unsupportedURL)
    }
}

struct StickerShopNoSnapshots: PackShopSnapshotStoring {
    func read(domains: [PackDomain]?) -> CacheResult<PackShopResponse> { .empty }
    func write(_ state: PackShopState, domains: [PackDomain]?) {}
}

struct StickerShopNoRecency: PackInstallRecording {
    func recordInstall(domain: PackDomain, slug: String, at date: Date) {}
    func forget(domain: PackDomain, slug: String) {}
    func installDates() -> [String: Date] { [:] }
}

@MainActor
extension PackShopStore {
    /// Une vitrine qui ne lit que son double : ni cache de l'appareil, ni réseau.
    static func double(_ service: StickerShopServiceDouble) -> PackShopStore {
        PackShopStore(service: service, snapshots: StickerShopNoSnapshots(), recency: StickerShopNoRecency())
    }
}

@MainActor
final class StickerShelfRefreshCounter: InstalledStickerShelfProviding {
    private(set) var refreshes = 0
    var shelf: StickerInstalledShelf? { nil }
    func refresh() async { refreshes += 1 }
    func migrateUsage() async {}
}
