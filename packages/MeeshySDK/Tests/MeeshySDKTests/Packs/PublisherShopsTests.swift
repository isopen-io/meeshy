import CryptoKit
import XCTest
@testable import MeeshySDK

private enum SHA256Hex {
    static func of(_ data: Data) -> String { SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined() }
}

/// **Les trois boutiques d'un créateur** (#24017, contrat #24020) : stickers, décorations
/// (bannière et avatar) et achievements, chacune présente SEULEMENT si le créateur y a des
/// créations, chaque pack avec ses exemples et son état pour le lecteur.
final class PublisherShopsTests: XCTestCase {

    private static let meeshy = PackPublisherRef(slug: "meeshy", name: "Meeshy", verified: true, official: true)
    private static let lumiere = PackPublisherRef(slug: "lumiere", name: "Studio Lumière", verified: false, official: false)

    private static let servedJSON = """
    {"success":true,"data":{
      "publisher":{"slug":"meeshy","name":"Meeshy","verified":true,"official":true},
      "shops":[
        {"shop":"stickers","packs":[
          {"domain":"sticker","slug":"amour","name":"Amour","installed":true,"removable":true,
           "examples":[{"key":"coeur","image":"/api/v1/pack-assets/0123456789abcdef.webp"},
                       {"key":"bisou","image":"/api/v1/pack-assets/fedcba9876543210.webp"},
                       {"key":"calin","image":null}]},
          {"slug":"sans-domaine"}
        ]},
        {"shop":"hologrammes","packs":[{"domain":"sticker","slug":"x","name":"X","installed":false,"removable":true,"examples":[]}]},
        {"shop":"decorations","packs":[
          {"domain":"banner","slug":"ciel","name":"Ciel","installed":false,"removable":true,
           "examples":[{"key":"aube","image":null},{"key":"zenith","image":null}],
           "contract":{"src":"0123456789abcdef.json","bytes":12,"sha256":"0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"}},
          {"domain":"avatar-ring","slug":"anneaux","name":"Anneaux","installed":true,"removable":false,"examples":[]}
        ]},
        {"shop":"achievements","packs":[]}
      ]}}
    """

    // MARK: Le contrat

    func test_kind_ranksEachDomainInExactlyOneShop_andWallpapersInNone() {
        XCTAssertEqual(PublisherShopKind.of(.sticker), .stickers)
        XCTAssertEqual(PublisherShopKind.of(.banner), .decorations)
        XCTAssertEqual(PublisherShopKind.of(.bannerFrame), .decorations)
        XCTAssertEqual(PublisherShopKind.of(.avatarRing), .decorations)
        XCTAssertEqual(PublisherShopKind.of(.gloryFrame), .achievements)
        XCTAssertNil(PublisherShopKind.of(.wallpaper))
        XCTAssertNil(PublisherShopKind.of(.unknown))
        XCTAssertEqual(PublisherShopKind.allCases, [.stickers, .decorations, .achievements])
        XCTAssertEqual(PublisherShopKind.stickers.domains, [.sticker])
        XCTAssertEqual(PublisherShopKind.decorations.domains, [.banner, .bannerFrame, .avatarRing])
        XCTAssertEqual(PublisherShopKind.achievements.domains, [.gloryFrame])
    }

    func test_service_readsTheCreatorShops_dropsUnknownShopsAndUnreadablePacks_andKeepsExamples() async throws {
        let mock = MockAPIClient()
        mock.stubWire("/publishers/meeshy/shops", json: Self.servedJSON)

        let shops = try await PublisherShopsService(api: mock).shops(slug: "meeshy")

        XCTAssertEqual(shops.publisher, Self.meeshy)
        XCTAssertEqual(shops.shops.map(\.shop), [.stickers, .decorations],
                       "une boutique inconnue ou vide est absente, jamais grisée")
        let amour = try XCTUnwrap(shops.shops.first?.packs.first)
        XCTAssertEqual(amour.domain, .sticker)
        XCTAssertEqual(amour.pack.slug, "amour")
        XCTAssertTrue(amour.pack.installed)
        XCTAssertEqual(amour.pack.examples.map(\.key), ["coeur", "bisou", "calin"])
        XCTAssertEqual(amour.pack.examples.first?.image, "/api/v1/pack-assets/0123456789abcdef.webp")
        XCTAssertNil(amour.pack.examples.last?.image)
        XCTAssertEqual(shops.shops.first?.packs.count, 1, "un pack sans domaine tombe seul")
        let ciel = try XCTUnwrap(shops.shops.last?.packs.first)
        XCTAssertEqual(ciel.pack.contract?.src, "0123456789abcdef.json", "le contrat dessine les exemples sans image")
        XCTAssertEqual(mock.lastRequest?.endpoint, "/publishers/meeshy/shops")
    }

    func test_service_onAnOldServer_fallsBackOnTheSingleShopFilteredByPublisher() async throws {
        let mock = MockAPIClient()
        mock.stubError("/publishers/lumiere/shops", error: APIError.serverError(404, "Not found"))
        mock.stub("/packs/shop", result: APIResponse(success: true, data: PackShopResponse(sections: [
            PackShopSection(domain: .sticker, packs: [
                ShopPack(slug: "soleil", name: "Soleil", publisher: Self.lumiere),
                ShopPack(slug: "amour", name: "Amour", publisher: Self.meeshy),
            ]),
            PackShopSection(domain: .wallpaper, packs: [ShopPack(slug: "fond", name: "Fond", publisher: Self.lumiere)]),
            PackShopSection(domain: .gloryFrame, packs: [ShopPack(slug: "or", name: "Or", publisher: Self.lumiere)]),
        ]), error: nil))

        let shops = try await PublisherShopsService(api: mock).shops(slug: "lumiere")

        XCTAssertEqual(shops.publisher, Self.lumiere)
        XCTAssertEqual(shops.shops.map(\.shop), [.stickers, .achievements])
        XCTAssertEqual(shops.shops.flatMap(\.packs).map(\.pack.slug), ["soleil", "or"],
                       "ni le pack d'un autre créateur, ni un fond, qui n'a pas de boutique de créateur")
    }

    func test_service_aRealFailureIsNotSwallowedByTheFallback() async {
        let mock = MockAPIClient()
        mock.stubError("/publishers/meeshy/shops", error: APIError.serverError(500, "boom"))
        do {
            _ = try await PublisherShopsService(api: mock).shops(slug: "meeshy")
            XCTFail("un 500 n'est pas un ancien serveur")
        } catch {
            XCTAssertEqual(PackHTTPStatus.code(of: error), 500)
        }
    }

    // MARK: La vitrine du créateur, branchée sur le magasin commun

    func test_scopedShop_servesTheCreatorPacksGroupedByDomain_andInstallsThroughTheDomainRoutes() async throws {
        let mock = MockAPIClient()
        mock.stubWire("/publishers/meeshy/shops", json: Self.servedJSON)

        let response = try await PublisherScopedShopService(slug: "meeshy", api: mock).shop(domains: nil)

        XCTAssertEqual(response.sections.map(\.domain), [.sticker, .banner, .avatarRing])
        XCTAssertEqual(response.packs(in: .sticker).first?.examples.count, 3)
    }

    func test_shopPack_examplesSurviveACacheRoundTrip_andAPurchaseWhoseAnswerHasNone() throws {
        let example = PackShopExample(key: "aube", image: nil)
        let pack = ShopPack(slug: "ciel", name: "Ciel", price: 20, owned: false, examples: [example])
        let encoded = try JSONEncoder().encode(pack)
        XCTAssertEqual(try JSONDecoder().decode(ShopPack.self, from: encoded).examples, [example])

        let state = PackShopState(sections: [PackShopSection(domain: .banner, packs: [pack])], balance: 50)
        let bought = ShopPack(slug: "ciel", name: "Ciel", installed: true, price: 20, owned: true)
        let settled = state.purchaseSettled(.banner, "ciel", PackPurchaseResponse(pack: bought, balance: 30))
        XCTAssertEqual(settled.pack(.banner, "ciel")?.examples, [example],
                       "la réponse d'un achat ne sert pas d'exemples : ceux de la vitrine restent")
        XCTAssertEqual(settled.pack(.banner, "ciel")?.installed, true)
    }

    func test_examples_neverShowMoreThanSeven() {
        let many = (0..<12).map { PackShopExample(key: "k\($0)", image: nil) }
        let pack = ShopPack(slug: "p", name: "P", examples: many)
        XCTAssertEqual(pack.shownExamples.map(\.key), ["k0", "k1", "k2", "k3", "k4", "k5", "k6"])
        XCTAssertEqual(PackShopExample.maximum, 7)
    }

    // MARK: Le cache, rangé par créateur

    func test_scopedSnapshot_isKeptPerCreator_andLeavesWithTheSession() {
        let defaults = UserDefaults(suiteName: "publisher-shops-\(UUID().uuidString)")!
        let meeshy = PackShopSnapshotStore(defaults: defaults, scope: "publisher.meeshy")
        let lumiere = PackShopSnapshotStore(defaults: defaults, scope: "publisher.lumiere")
        let all = PackShopSnapshotStore(defaults: defaults)
        meeshy.write(PackShopState(sections: [PackShopSection(domain: .sticker, packs: [ShopPack(slug: "amour", name: "Amour")])]),
                     domains: nil)

        guard case .fresh(let cached, _) = meeshy.read(domains: nil) else { return XCTFail("l'instantané du créateur se relit") }
        XCTAssertEqual(cached.packs(in: .sticker).map(\.slug), ["amour"])
        guard case .empty = lumiere.read(domains: nil) else { return XCTFail("un autre créateur n'hérite de rien") }
        guard case .empty = all.read(domains: nil) else { return XCTFail("la vitrine unique n'hérite de rien") }

        PackShopSnapshotStore(defaults: defaults).clearAll()
        guard case .empty = meeshy.read(domains: nil) else { return XCTFail("l'instantané part avec la session") }
    }

    // MARK: Le film d'un exemple, lu au magasin adressé

    private struct StubFetcher: PackAssetFetching {
        let bytes: Data
        func fetch(file name: String) async throws -> Data { bytes }
    }

    func test_store_givesAVerifiedFilmAPath_andRefusesBytesThatAreNotTheNamedOnes() async throws {
        let bytes = Data("{\"v\":\"5.7\"}".utf8)
        let digest = SHA256Hex.of(bytes)
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        let store = ContentAddressedStore(directory: directory, fetcher: StubFetcher(bytes: bytes))
        let film = try XCTUnwrap(PackAssetFile(servedPath: "/api/v1/pack-assets/\(digest.prefix(16)).lottie"))

        let url = try await store.fileURL(for: film)
        XCTAssertEqual(try Data(contentsOf: url), bytes)

        let forged = try XCTUnwrap(PackAssetFile(name: "0123456789abcdef.lottie"))
        do {
            _ = try await store.fileURL(for: forged)
            XCTFail("des octets qui ne sont pas ceux du nom ne s'écrivent pas")
        } catch {
            XCTAssertEqual(error as? ContentAddressedStoreError, .digestMismatch)
        }
    }

    // MARK: Les créateurs, lus dans la vitrine

    func test_directory_listsEachCreatorOnce_officialFirst_withOnlyTheShopsTheyFill() {
        let state = PackShopState(sections: [
            PackShopSection(domain: .sticker, packs: [
                ShopPack(slug: "soleil", name: "Soleil", publisher: Self.lumiere),
                ShopPack(slug: "amour", name: "Amour", publisher: Self.meeshy),
                ShopPack(slug: "orphelin", name: "Orphelin"),
            ]),
            PackShopSection(domain: .avatarRing, packs: [ShopPack(slug: "anneaux", name: "Anneaux", publisher: Self.meeshy)]),
            PackShopSection(domain: .gloryFrame, packs: [ShopPack(slug: "or", name: "Or", publisher: Self.meeshy)]),
            PackShopSection(domain: .wallpaper, packs: [
                ShopPack(slug: "fond", name: "Fond", publisher: PackPublisherRef(slug: "fonds", name: "Fonds", verified: false, official: false)),
            ]),
        ])

        let directory = PublisherDirectory.entries(in: state)

        XCTAssertEqual(directory.map(\.publisher.slug), ["meeshy", "lumiere"],
                       "un créateur sans boutique (que des fonds) n'apparaît pas")
        XCTAssertEqual(directory.first?.shops, [.stickers, .decorations, .achievements])
        XCTAssertEqual(directory.last?.shops, [.stickers])
        XCTAssertEqual(directory.first?.packCount, 3)
        XCTAssertNil(PublisherDirectory.entries(in: PackShopState()).first)
    }
}
