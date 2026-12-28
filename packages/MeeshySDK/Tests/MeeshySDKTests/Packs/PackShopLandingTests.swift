import XCTest
@testable import MeeshySDK

/// **Ce sur quoi la Boutique s'ouvre** (#26352, porteur : « on n'a pas besoin de boutique d'exemple,
/// on a la boutique Meeshy et c'est suffisant »).
///
/// Un seul créateur : ses boutiques paraissent tout de suite, stickers d'abord, sans liste de
/// créateurs ni fiche entre les deux. Dès qu'un second créateur existe, la liste revient d'elle-même :
/// la règle ne lit que l'annuaire que la vitrine sert, jamais un nom de créateur.
final class PackShopLandingTests: XCTestCase {

    private static let meeshy = PackPublisherRef(slug: "meeshy", name: "Meeshy", verified: true, official: true)
    private static let lumiere = PackPublisherRef(slug: "lumiere", name: "Studio Lumière", verified: true, official: false)

    private func pack(_ slug: String, by publisher: PackPublisherRef?) -> ShopPack {
        ShopPack(slug: slug, name: slug.capitalized, publisher: publisher)
    }

    private func state(_ sections: [(PackDomain, [ShopPack])]) -> PackShopState {
        PackShopState(sections: sections.map { PackShopSection(domain: $0.0, packs: $0.1) })
    }

    private var meeshyAlone: PackShopState {
        state([
            (.gloryFrame, [pack("or", by: Self.meeshy)]),
            (.sticker, [pack("amour", by: Self.meeshy), pack("mee", by: Self.meeshy)]),
            (.banner, [pack("ciel", by: Self.meeshy)]),
            (.wallpaper, [pack("fond", by: Self.meeshy)]),
        ])
    }

    private var twoCreators: PackShopState {
        state([
            (.sticker, [pack("amour", by: Self.meeshy), pack("neon", by: Self.lumiere)]),
            (.banner, [pack("ciel", by: Self.meeshy)]),
        ])
    }

    private func landing(_ door: PackShopDoor = PackShopDoor(), in state: PackShopState,
                         loadFailed: Bool = false) -> PackShopLanding {
        PackShopLanding.resolve(door: door, state: state, loadFailed: loadFailed)
    }

    private func assertCreatorShops(_ landing: PackShopLanding, creator slug: String, opening: PublisherShopKind,
                                    file: StaticString = #filePath, line: UInt = #line) {
        guard case .creatorShops(let creator, let shown) = landing else {
            return XCTFail("attendu : les boutiques du créateur, reçu \(landing)", file: file, line: line)
        }
        XCTAssertEqual(creator.publisher.slug, slug, file: file, line: line)
        XCTAssertEqual(shown, opening, file: file, line: line)
    }

    // MARK: La porte sans domaine (Réglages, « Plus de stickers »)

    func test_oneCreator_opensItsShopsDirectly_stickersFirst() {
        let opened = landing(in: meeshyAlone)

        assertCreatorShops(opened, creator: "meeshy", opening: .stickers)
        guard case .creatorShops(let creator, _) = opened else { return }
        XCTAssertEqual(creator.shops, [.stickers, .decorations, .achievements],
                       "seulement les boutiques qu'il remplit, dans leur ordre")
    }

    func test_oneCreatorWithoutStickers_opensOnTheFirstShopItFills() {
        let onlyFrames = state([(.gloryFrame, [pack("or", by: Self.meeshy)])])

        assertCreatorShops(landing(in: onlyFrames), creator: "meeshy", opening: .achievements)
    }

    func test_severalCreators_keepTheCreatorsList_officialFirst() {
        guard case .creators(let creators) = landing(in: twoCreators) else {
            return XCTFail("deux créateurs : la liste des créateurs")
        }
        XCTAssertEqual(creators.map(\.publisher.slug), ["meeshy", "lumiere"])
    }

    func test_theCreatorsListComesBackByItself_whenASecondCreatorAppears() {
        let before = state([(.sticker, [pack("amour", by: Self.meeshy)])])
        let after = state([(.sticker, [pack("amour", by: Self.meeshy), pack("neon", by: Self.lumiere)])])

        assertCreatorShops(landing(in: before), creator: "meeshy", opening: .stickers)
        guard case .creators(let creators) = landing(in: after) else {
            return XCTFail("un second créateur ramène la liste, sans drapeau ni nouvelle version")
        }
        XCTAssertEqual(creators.count, 2)
    }

    func test_anyLoneCreator_opensItsShops_whateverItsName() {
        let lumiereAlone = state([(.sticker, [pack("neon", by: Self.lumiere)])])

        assertCreatorShops(landing(in: lumiereAlone), creator: "lumiere", opening: .stickers)
    }

    func test_noCreator_keepsTheCreatorsList_whichSaysThereIsNothing() {
        let unsigned = state([(.sticker, [pack("ancien", by: nil)]), (.wallpaper, [pack("fond", by: Self.meeshy)])])

        XCTAssertEqual(landing(in: unsigned), .creators([]))
        XCTAssertEqual(landing(in: state([])), .creators([]))
    }

    // MARK: Lecture en cours, cache, échec

    func test_nothingReadYet_keepsTheSkeleton_andAFailedFirstReadOffersToRetry() {
        XCTAssertEqual(landing(in: PackShopState()), .loading)
        XCTAssertEqual(landing(in: PackShopState(), loadFailed: true), .unavailable)
    }

    func test_aCachedShop_decidesAtOnce_evenWhileItsRefreshFails() {
        assertCreatorShops(landing(in: meeshyAlone, loadFailed: true), creator: "meeshy", opening: .stickers)
        guard case .creators = landing(in: twoCreators, loadFailed: true) else {
            return XCTFail("un contenu déjà lu décide, sans squelette ni écran d'erreur")
        }
    }

    // MARK: La porte qui nomme les stickers

    func test_stickerDoor_opensTheLoneCreatorStickerShop() {
        let door = PackShopDoor(domain: .sticker)

        XCTAssertTrue(PackShopLanding.readsCreators(door))
        assertCreatorShops(landing(door, in: meeshyAlone), creator: "meeshy", opening: .stickers)
    }

    func test_stickerDoor_waitsForTheShop_thenKeepsItsVitrine_whenThereIsNoLoneStickerCreator() {
        let door = PackShopDoor(domain: .sticker)
        let noStickers = state([(.banner, [pack("ciel", by: Self.meeshy)])])
        let unsigned = state([(.sticker, [pack("ancien", by: nil)])])

        XCTAssertEqual(landing(door, in: PackShopState()), .loading)
        XCTAssertEqual(landing(door, in: PackShopState(), loadFailed: true), .unavailable)
        XCTAssertEqual(landing(door, in: twoCreators), .vitrine, "plusieurs créateurs : la vitrine filtrée d'avant")
        XCTAssertEqual(landing(door, in: noStickers), .vitrine, "le seul créateur n'a pas de stickers")
        XCTAssertEqual(landing(door, in: unsigned), .vitrine, "un ancien serveur ne signe pas ses packs")
    }

    // MARK: Les portes qui gardent leur vitrine

    func test_aDoorThatNamesAPack_keepsTheVitrineThatFocusesIt_withoutReadingTheCreators() {
        for door in [PackShopDoor(domain: .sticker, pack: "chats-de-paris"), PackShopDoor(pack: "chats-de-paris")] {
            XCTAssertFalse(PackShopLanding.readsCreators(door))
            XCTAssertEqual(landing(door, in: PackShopState()), .vitrine, "aucune attente : la vitrine se lit seule")
            XCTAssertEqual(landing(door, in: meeshyAlone), .vitrine)
        }
    }

    func test_otherDomainDoors_keepTheirVitrine() {
        for domain in [PackDomain.wallpaper, .banner, .bannerFrame, .avatarRing, .gloryFrame, .unknown] {
            let door = PackShopDoor(domain: domain)
            XCTAssertFalse(PackShopLanding.readsCreators(door), "\(domain)")
            XCTAssertEqual(landing(door, in: PackShopState()), .vitrine, "\(domain)")
            XCTAssertEqual(landing(door, in: meeshyAlone), .vitrine, "\(domain)")
        }
    }
}
