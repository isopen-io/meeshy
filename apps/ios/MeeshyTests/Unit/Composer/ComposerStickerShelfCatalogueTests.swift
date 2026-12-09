import XCTest
import SwiftUI
import Combine
import MeeshyUI
@testable import MeeshySDK
@testable import Meeshy

/// **#22939, #23116 — la vue Stickers à plat sert le catalogue Meeshy.**
///
/// Le catalogue n'est plus une page de la feuille : ses stickers se rangent sous leur puce et leur humeur, la
/// recherche unique les trouve par le sens, le texte en appelle dans « Suggérés », et seul ce que ce binaire sait
/// dessiner est servi.
@MainActor
final class ComposerStickerShelfCatalogueTests: XCTestCase {

    // MARK: - Le catalogue de l'épreuve

    private static let calinA = StickerCatalogueEntry(
        id: "animes.duo-calin-a", pack: "meeshy-animes", title: "Câlin ?", mood: "tendresse", category: "duo",
        keywords: ["câlin"], duo: StickerCatalogueDuo(key: "calin", role: .a))
    private static let calinEntier = StickerCatalogueEntry(
        id: "animes.duo-calin", pack: "meeshy-animes", title: "Câlin", mood: "tendresse", category: "duo",
        keywords: ["câlin"], duo: StickerCatalogueDuo(key: "calin", role: .fusion))
    private static let tkt = StickerCatalogueEntry(
        id: "fait-main.jeune-tkt", pack: "meeshy-fait-main", title: "TKT", mood: "cool", category: "jeune",
        keywords: ["tkt"])
    private static let bravo = StickerCatalogueEntry(
        id: "fait-main.bravo-main", pack: "meeshy-fait-main", title: "Bravo", mood: "joie", category: "felicitations",
        keywords: ["bravo"])
    private static let sansFilm = StickerCatalogueEntry(
        id: "fait-main.sans-film", pack: "meeshy-fait-main", title: "Chapeau", mood: "joie", category: "divers",
        keywords: ["bravo"])

    private static let stickers = [calinA, calinEntier, tkt, bravo, sansFilm]
    private static let filmed = [calinA, calinEntier, tkt, bravo]

    /// Le document français porte les mots-clés du catalogue : sans lui, aucun mot n'appelle un sticker.
    private static let french = StickerCatalogueLanguageDocument(lang: "fr")
    private static let english = StickerCatalogueLanguageDocument(
        lang: "en", titles: ["fait-main.bravo-main": "Well done"])

    private static func source(
        language: String = "fr",
        documents: [StickerCatalogueLanguageDocument] = [french],
        stickers: [StickerCatalogueEntry] = stickers,
        redrawn: [MeeSticker] = []
    ) throws -> StickerCatalogueSource {
        let rows = filmed.reduce(into: [String: [String: [Any]]]()) { rows, entry in
            let parts = entry.id.split(separator: ".").map(String.init)
            rows[parts[0], default: [:]][parts[1]] = ["abcdef12", 0, "0123456789abcdef"]
        }
        let films: [String: Any] = ["version": 1, "fps": 30, "films": rows]
        let filmIndex = try XCTUnwrap(StickerFilmIndex(data: try JSONSerialization.data(withJSONObject: films)))
        let index = StickerSearchIndex(
            core: StickerCatalogueCore(moods: ["joie", "tendresse", "cool"], stickers: stickers), documents: documents)
        return StickerCatalogueSource(index: index, films: filmIndex, language: language,
                                      mee: { templateId in redrawn.first { $0.templateId == templateId } })
    }

    // MARK: - Les Mee de l'épreuve

    private func mee(_ id: String, _ emoji: String, _ intent: MeeSticker.Intent) -> MeeSticker {
        MeeSticker(id: id, tab: .mee, intent: intent, title: id, emoji: emoji, animated: false)
    }

    private var catalog: [MeeSticker] {
        [mee("coucou", "👋", .bonjour), mee("gateau", "🎂", .fete), mee("fete", "🥳", .fete),
         mee("danse", "💃", .fete), mee("rose", "🌹", .amour)]
    }

    private func suggested(_ text: String, catalogue: StickerCatalogueSource?) -> ComposerStickerShelf.Suggested? {
        ComposerStickerShelf.suggested(reading: ComposerTextReading(text: text), catalog: catalog, catalogue: catalogue)
    }

    // MARK: - Le catalogue servi à la vue à plat (#23116)

    /// Seul ce que ce binaire sait dessiner est servi : ni le sticker sans film, ni l'entier d'un duo.
    func test_shelf_servesOnlyWhatThisBuildDraws_withItsMoodsInTheReaderLanguage() throws {
        let source = try Self.source()
        let shelf = StickerCatalogueShelf.serving(source, completing: []) { _, _ in AnyView(EmptyView()) }

        XCTAssertEqual(shelf.entries.map(\.id), ["animes.duo-calin-a", "fait-main.jeune-tkt", "fait-main.bravo-main"])
        XCTAssertEqual(shelf.moodOrder, ["joie", "tendresse", "cool"])
        XCTAssertEqual(shelf.moodTitle("joie"), source.moodLabel("joie"))
    }

    /// La recherche unique de la vue trouve le catalogue par le sens, sans jamais rendre ce qui n'est pas offert.
    /// Elle rend les identifiants des CASES de la vue.
    func test_shelf_search_findsByMeaning_andOnlyWhatIsOffered() throws {
        let shelf = StickerCatalogueShelf.serving(try Self.source(), completing: []) { _, _ in AnyView(EmptyView()) }

        XCTAssertEqual(shelf.search("bravo"), [StickerShelfItem.catalogue(Self.bravo).id], "le sticker sans film n'est pas rendu")
        XCTAssertEqual(shelf.search("   "), [])
    }

    // MARK: - La recherche trouve aussi les Mee (#22958)

    private static let meeCoucou = MeeSticker(
        id: "mee-coucou", tab: .mee, intent: .bonjour, title: "Coucou", emoji: "👋", animated: true)
    /// Rangé par le catalogue sous un mot que son titre ne porte pas : seul le SENS le trouve.
    private static let coucouDeMee = StickerCatalogueEntry(
        id: "mee.mee-coucou", pack: "mee", title: "Coucou", mood: "joie", category: "bonjour",
        keywords: ["salut"], emoji: "👋", render: .mee)
    private static let coucouEncore = StickerCatalogueEntry(
        id: "mee-et-meo.mee-coucou", pack: "mee-et-meo", title: "Coucou", mood: "joie", category: "bonjour",
        keywords: ["salut"], emoji: "👋", render: .mee)

    func test_shelf_search_findsTheMeeThisBinaryRedraws_byMeaning_once() throws {
        let source = try Self.source(stickers: Self.stickers + [Self.coucouDeMee, Self.coucouEncore],
                                     redrawn: [Self.meeCoucou])
        let shelf = StickerCatalogueShelf.serving(source, completing: []) { _, _ in AnyView(EmptyView()) }

        XCTAssertEqual(shelf.search("salut"), [StickerShelfItem.mee(Self.meeCoucou).id])
        XCTAssertFalse(shelf.entries.map(\.id).contains(Self.coucouDeMee.id), "un Mee ne se parcourt pas en double")
    }

    func test_shelf_search_aMeeThisBinaryDoesNotRedraw_isNotFound() throws {
        let source = try Self.source(stickers: Self.stickers + [Self.coucouDeMee])
        let shelf = StickerCatalogueShelf.serving(source, completing: []) { _, _ in AnyView(EmptyView()) }

        XCTAssertEqual(shelf.search("salut"), [])
    }

    /// Les compléments de la moitié qui attend ouvrent la vue sur Duo, en tête.
    func test_shelf_complements_areThoseOfTheAwaitedHalf() throws {
        let shelf = StickerCatalogueShelf.serving(try Self.source(), completing: [Self.calinA.templateId]) { _, _ in AnyView(EmptyView()) }

        XCTAssertEqual(shelf.complements.map(\.id), ["animes.duo-calin-a"])
    }

    func test_cell_aHalfOfAPair_isSigned_theWholeNever() {
        XCTAssertTrue(StickerCatalogueCell.playsInPair(Self.calinA))
        XCTAssertFalse(StickerCatalogueCell.playsInPair(Self.calinEntier), "le sticker entier n'appelle personne")
        XCTAssertFalse(StickerCatalogueCell.playsInPair(Self.tkt))
    }

    // MARK: - Ce que le sens du texte appelle

    func test_suggested_aWordThatMeansACatalogueSticker_isSuggested_evenWithoutAnyMee() throws {
        let served = try XCTUnwrap(suggested("bravo à toi", catalogue: try Self.source()))

        XCTAssertEqual(served.items.map(\.id), ["cat.fait-main.bravo-main"], "le sticker sans film n'est pas proposé")
        XCTAssertNil(served.word, "le mot affiché est celui qui appelle un Mee ; sans Mee, le titre reste « Suggérés »")
        XCTAssertNil(suggested("bravo à toi", catalogue: nil))
    }

    func test_suggested_keepsTheMeeOfTheText_first_andAddsTheCatalogue() throws {
        let text = "Bon anniversaire, bravo !"
        let alone = try XCTUnwrap(suggested(text, catalogue: nil))

        let served = try XCTUnwrap(suggested(text, catalogue: try Self.source()))

        XCTAssertEqual(served.items.first?.id, "gateau")
        XCTAssertEqual(served.word, alone.word)
        XCTAssertEqual(served.stickers, alone.stickers, "les Mee gardent leur ordre")
        XCTAssertTrue(served.items.map(\.id).contains("cat.fait-main.bravo-main"))
        XCTAssertEqual(served.items.count, alone.items.count + 1)
    }

    func test_suggestions_ofABlankText_callNothing() throws {
        XCTAssertEqual(ComposerStickerShelf.suggestions(for: ComposerTextReading(text: "  \n"), in: try Self.source()), [])
    }

    // MARK: - Ce que la palette retient d'une case

    func test_itemUsage_isTheSameEntryWhenSentAndWhenPinned() {
        let rose = catalog[4]

        XCTAssertEqual(ComposerStickerShelf.Item.mee(rose).usage, .mee(rose))
        XCTAssertEqual(ComposerStickerShelf.Item.catalogue(Self.tkt, title: "TKT").usage,
                       .catalogue(templateId: "cat.fait-main.jeune-tkt"))
        XCTAssertEqual(ComposerStickerShelf.Item.catalogue(Self.tkt, title: "TKT").id, "cat.fait-main.jeune-tkt")
        XCTAssertNil(ComposerStickerShelf.Item.catalogue(Self.tkt, title: "TKT").meeSticker)
        XCTAssertEqual(ComposerStickerShelf.Item.catalogue(Self.tkt, title: "TKT").shelfItem, .catalogue(Self.tkt))
        XCTAssertEqual(ComposerStickerShelf.Item.mee(rose).shelfItem, .mee(rose))
    }

    // MARK: - L'état que le panneau sert

    func test_drawerState_serving_readsThePaletteAgain_andServesTheCatalogue() throws {
        let defaults = try XCTUnwrap(UserDefaults(suiteName: "test.\(UUID().uuidString)"))
        let usage = StickerUsageStore(defaults: defaults, accountChanges: Just(nil).eraseToAnyPublisher())
        let state = ComposerStickerDrawerState(reading: ComposerTextReading(text: "tkt"), pick: nil, chosen: nil,
                                               usage: usage) { _ in }
        XCTAssertFalse(state.chips.contains(.recents))
        XCTAssertFalse(state.chips.contains(.suggested), "tant que le catalogue n'est pas lu, son sens n'appelle rien")

        usage.noteUse(.catalogue(templateId: Self.tkt.templateId))
        let served = state.serving(try Self.source())

        XCTAssertEqual(served.chips, [.suggested, .recents, .normal, .instant, .duo])
        XCTAssertEqual(served.chip, .recents, "sans sticker tiré du texte, Récents ouvre le panneau")
        XCTAssertEqual(served.host(accent: .red).suggested.map(\.id), ["cat:fait-main.jeune-tkt"])
    }

    // MARK: - Le catalogue gardé pour la session

    func test_catalogueHolder_refresh_keepsWhatItRead_whenARereadFails() async throws {
        let source = try Self.source()
        let answers = CatalogueAnswers([source, nil])
        let sut = ComposerStickerCatalogue(read: { await answers.next() })
        XCTAssertNil(sut.source)

        await sut.refresh()
        XCTAssertEqual(sut.source?.offeredIds, source.offeredIds)

        await sut.refresh()
        XCTAssertEqual(sut.source?.offeredIds, source.offeredIds, "une relecture qui échoue ne retire pas ce qui est lu")
        let reads = await answers.reads
        XCTAssertEqual(reads, 2)
    }
}

/// Les réponses successives du catalogue, dans l'ordre où le panneau le relit.
private actor CatalogueAnswers {
    private var queue: [StickerCatalogueSource?]
    private(set) var reads = 0

    init(_ queue: [StickerCatalogueSource?]) {
        self.queue = queue
    }

    func next() -> StickerCatalogueSource? {
        reads += 1
        return queue.isEmpty ? nil : queue.removeFirst()
    }
}
