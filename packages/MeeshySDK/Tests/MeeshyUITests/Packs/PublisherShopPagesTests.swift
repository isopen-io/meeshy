import XCTest
@testable import MeeshyUI
import MeeshySDK

// MARK: - La Boutique s'ouvre par le créateur (#24017)

private let meeshy = PackPublisherRef(slug: "meeshy", name: "Meeshy", verified: true, official: true)

private func example(_ key: String, image: String? = nil) -> PackShopExample { PackShopExample(key: key, image: image) }

private func pack(_ slug: String, examples: [String] = [], installed: Bool = false, removable: Bool = true) -> ShopPack {
    ShopPack(slug: slug, name: slug.capitalized, installed: installed, removable: removable, publisher: meeshy,
             examples: examples.map { example($0) })
}

private func state(_ sections: [(PackDomain, [ShopPack])]) -> PackShopState {
    PackShopState(sections: sections.map { PackShopSection(domain: $0.0, packs: $0.1) })
}

private final class StubPublisherShops: PublisherShopsProviding, @unchecked Sendable {
    var result: Result<PublisherShops, Error>
    private(set) var reads = 0
    init(_ result: Result<PublisherShops, Error>) { self.result = result }
    func shops(slug: String) async throws -> PublisherShops {
        reads += 1
        return try result.get()
    }
}

private final class StubBase: PackShopProviding, @unchecked Sendable {
    var installResult: Result<ShopPack, Error>
    private(set) var installs: [(Bool, PackDomain, String)] = []
    init(installResult: Result<ShopPack, Error>) { self.installResult = installResult }
    func shop(domains: [PackDomain]?) async throws -> PackShopResponse { PackShopResponse(sections: []) }
    func setInstalled(_ installed: Bool, domain: PackDomain, slug: String) async throws -> ShopPack {
        installs.append((installed, domain, slug))
        return try installResult.get()
    }
    func purchase(domain: PackDomain, slug: String, requestId: String) async throws -> PackPurchaseResponse {
        throw URLError(.notConnectedToInternet)
    }
}

private struct NoSnapshots: PackShopSnapshotStoring {
    func read(domains: [PackDomain]?) -> CacheResult<PackShopResponse> { .empty }
    func write(_ state: PackShopState, domains: [PackDomain]?) {}
}

@MainActor
final class PublisherShopCatalogTests: XCTestCase {

    func test_kinds_areOnlyTheShopsTheCreatorFills_inTheirOrder_andNilBeforeAnyRead() {
        XCTAssertNil(PublisherShopCatalog.kinds(in: PackShopState()))
        let filled = state([(.gloryFrame, [pack("or")]), (.sticker, [pack("amour")]), (.wallpaper, [pack("fond")])])
        XCTAssertEqual(PublisherShopCatalog.kinds(in: filled), [.stickers, .achievements],
                       "pas de bouton Décorations sans décoration — absent, jamais grisé")
        XCTAssertEqual(PublisherShopCatalog.kinds(in: state([(.wallpaper, [pack("fond")])])), [])
    }

    func test_decorations_gatherBannersFramesAndRings_inTheShopOrder() {
        let filled = state([(.avatarRing, [pack("anneaux")]), (.banner, [pack("ciel")]), (.bannerFrame, [pack("grec")])])
        XCTAssertEqual(PublisherShopCatalog.items(of: .decorations, in: filled).map(\.pack.slug), ["ciel", "grec", "anneaux"])
    }

    func test_creatorSample_showsBannerAndAvatarApart_andTakesOneExampleOfEachPackInTurn_upToSeven() {
        let filled = state([
            (.banner, [pack("ciel", examples: ["aube", "zenith", "crepuscule"]), pack("mer", examples: ["vague"])]),
            (.avatarRing, [pack("anneaux", examples: (1...9).map { "r\($0)" })]),
        ])

        XCTAssertEqual(PublisherShopSampleGroup.groups(of: .decorations), [.banner, .avatar])
        XCTAssertEqual(PublisherShopSampleGroup.groups(of: .stickers), [.stickers])
        XCTAssertEqual(PublisherShopSampleGroup.groups(of: .achievements), [.achievement])
        XCTAssertEqual(PublisherShopCatalog.samples(of: .banner, in: filled).map { $0.example?.key },
                       ["aube", "vague", "zenith", "crepuscule"])
        XCTAssertEqual(PublisherShopCatalog.samples(of: .avatar, in: filled).count, 7)
        XCTAssertTrue(PublisherShopCatalog.samples(of: .stickers, in: filled).isEmpty)
    }

    func test_aPackWithoutServedExamples_showsItsCoverInstead() {
        let filled = state([(.sticker, [pack("ancien")])])
        let samples = PublisherShopCatalog.samples(of: .stickers, in: filled)
        XCTAssertEqual(samples.count, 1)
        XCTAssertNil(samples.first?.example)
        XCTAssertEqual(PublisherShopPackCard.samples(of: PublisherShopItem(domain: .sticker, pack: pack("ancien"))).count, 1)
    }

    func test_packCard_showsAtMostSevenExamples() {
        let item = PublisherShopItem(domain: .sticker, pack: pack("amour", examples: (1...12).map { "s\($0)" }))
        XCTAssertEqual(PublisherShopPackCard.samples(of: item).map { $0.example?.key },
                       ["s1", "s2", "s3", "s4", "s5", "s6", "s7"])
    }

    func test_button_saysDownloadThenDelete_andStillBuysAPaidPack() {
        let fresh = PackRow(slug: "amour", name: "Amour", installed: false)
        let kept = PackRow(slug: "amour", name: "Amour", installed: true)
        let paid = PackRow(slug: "ciel", name: "Ciel", installed: false, price: 20, owned: false)

        let download = PackShopView.buttonTitle(for: fresh, wording: .download)
        let delete = PackShopView.buttonTitle(for: kept, wording: .download)
        XCTAssertNotEqual(download, delete)
        XCTAssertNotEqual(download, PackShopView.buttonTitle(for: fresh), "la vitrine unique garde ses mots (Installer)")
        XCTAssertNotEqual(delete, PackShopView.buttonTitle(for: kept), "la vitrine unique garde ses mots (Retirer)")
        XCTAssertEqual(PackShopView.buttonTitle(for: paid, wording: .download), PackShopView.buttonTitle(for: paid),
                       "un pack payant s'achète d'abord, quelle que soit la boutique")
        XCTAssertTrue(PackShopView.buttonTitle(for: paid, wording: .download).contains("20"))
        XCTAssertEqual(PackShopView.voiceOverLabel(for: fresh, wording: .download), download + " Amour")
    }

    func test_creatorRow_namesOnlyTheShopsItFills() {
        XCTAssertEqual(PackCreatorsView.shopsLine([.stickers, .achievements]),
                       PublisherShopKind.stickers.title + " · " + PublisherShopKind.achievements.title)
        let entry = try? XCTUnwrap(PublisherDirectory.entries(in: state([(.sticker, [pack("amour")])])).first)
        let spoken = entry.map(PackCreatorsView.voiceOver) ?? ""
        XCTAssertTrue(spoken.hasPrefix("Meeshy, "), "le créateur se dit par son nom, pas « par Meeshy »")
        XCTAssertTrue(spoken.hasSuffix(PublisherShopKind.stickers.title))
        XCTAssertFalse(spoken.contains(PublisherShopKind.decorations.title))
    }

    func test_aBuiltinMeeExample_findsItsFilmInTheEmbeddedCatalogue_byItsCharacterPrefix() {
        XCTAssertEqual(PublisherShopCatalog.meeSticker(packSlug: "mee", key: "coucou")?.id, "mee-coucou")
        XCTAssertEqual(PublisherShopCatalog.meeSticker(packSlug: "meo", key: "salut")?.id, "meo-salut")
        XCTAssertEqual(PublisherShopCatalog.meeSticker(packSlug: "mee-et-meo", key: "duo-coucou")?.id, "duo-coucou")
        XCTAssertNil(PublisherShopCatalog.meeSticker(packSlug: "animes", key: "calin"),
                     "hors des packs intégrés, le film se lit au magasin des packs")
        XCTAssertNil(PublisherShopCatalog.meeSticker(packSlug: "mee", key: "inconnu"))
    }

    func test_aServedFilmExample_isAContentAddressedFilm_neverDecodedAsAnImage() throws {
        let film = try XCTUnwrap(PackAssetFile(servedPath: "/api/v1/pack-assets/0123456789abcdef.lottie"))
        let still = try XCTUnwrap(PackAssetFile(servedPath: "/api/v1/pack-assets/0123456789abcdef.webp"))
        XCTAssertTrue(PublisherShopCatalog.isFilm(film))
        XCTAssertFalse(PublisherShopCatalog.isFilm(still))
        XCTAssertNil(PackAssetFile(servedPath: "/api/v1/pack-assets/0123456789abcdef.exe"))
    }

    // MARK: Le magasin du créateur

    func test_showcase_givesTheCreatorPageAndItsShopsOneSharedStore() {
        var made: [String] = []
        let model = PackShowcaseModel(designs: EmbeddedPackElementDesigns(), language: "fr") { slug in
            made.append(slug)
            return PackShopStore(service: StubBase(installResult: .failure(URLError(.badURL))), snapshots: NoSnapshots())
        }
        let first = model.publisherShopStore(for: "meeshy")
        XCTAssertTrue(first === model.publisherShopStore(for: "meeshy"))
        XCTAssertFalse(first === model.publisherShopStore(for: "lumiere"))
        XCTAssertEqual(made, ["meeshy", "lumiere"])
    }

    func test_download_isOptimistic_thenConfirmedThroughTheDomainRoute_andKeepsTheExamples() async {
        let ciel = PublisherShopEntry(domain: .banner, pack: pack("ciel", examples: ["aube", "zenith", "nuit"]))
        let publishers = StubPublisherShops(.success(PublisherShops(publisher: meeshy, shops: [
            PublisherShopSection(shop: .decorations, packs: [ciel]),
        ])))
        let base = StubBase(installResult: .success(ShopPack(slug: "ciel", name: "Ciel", installed: true, installCount: 1)))
        let store = PackShopStore(service: PublisherScopedShopService(slug: "meeshy", publishers: publishers, base: base),
                                  snapshots: NoSnapshots())

        await store.load()
        XCTAssertEqual(PublisherShopCatalog.kinds(in: store.state), [.decorations])
        await store.tap(domain: .banner, slug: "ciel")

        XCTAssertEqual(base.installs.map(\.0), [true])
        XCTAssertEqual(base.installs.map(\.2), ["ciel"])
        XCTAssertEqual(store.state.pack(.banner, "ciel")?.installed, true)
        XCTAssertEqual(store.state.pack(.banner, "ciel")?.examples.map(\.key), ["aube", "zenith", "nuit"])
    }

    func test_aRefusedDownload_rollsBack_andSaysSo() async {
        let publishers = StubPublisherShops(.success(PublisherShops(publisher: meeshy, shops: [
            PublisherShopSection(shop: .stickers, packs: [PublisherShopEntry(domain: .sticker, pack: pack("amour", installed: true))]),
        ])))
        let base = StubBase(installResult: .failure(URLError(.notConnectedToInternet)))
        let store = PackShopStore(service: PublisherScopedShopService(slug: "meeshy", publishers: publishers, base: base),
                                  snapshots: NoSnapshots())

        await store.load()
        await store.tap(domain: .sticker, slug: "amour")

        XCTAssertEqual(base.installs.map(\.0), [false], "Supprimer retire le pack")
        XCTAssertEqual(store.state.pack(.sticker, "amour")?.installed, true, "le refus le rétablit")
        XCTAssertEqual(store.state.failure, .generic)
    }
}
