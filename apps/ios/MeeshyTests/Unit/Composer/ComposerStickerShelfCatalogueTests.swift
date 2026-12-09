import XCTest
import Combine
import MeeshyUI
@testable import MeeshySDK
@testable import Meeshy

/// **#22939 — l'onglet Stickers du panneau (+) sert aussi le catalogue Meeshy.**
///
/// « Suggérés », « Récents » et « Favoris » ne lisaient que les Mee : un sticker du catalogue qu'on venait
/// d'envoyer n'y revenait jamais, ne s'épinglait pas, et le sens du texte n'en appelait aucun. Une case est
/// maintenant un Mee ou un sticker du catalogue, et seul ce que ce binaire sait dessiner est servi.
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
        documents: [StickerCatalogueLanguageDocument] = [french]
    ) throws -> StickerCatalogueSource {
        let rows = filmed.reduce(into: [String: [String: [Any]]]()) { rows, entry in
            let parts = entry.id.split(separator: ".").map(String.init)
            rows[parts[0], default: [:]][parts[1]] = ["abcdef12", 0, "0123456789abcdef"]
        }
        let films: [String: Any] = ["version": 1, "fps": 30, "films": rows]
        let filmIndex = try XCTUnwrap(StickerFilmIndex(data: try JSONSerialization.data(withJSONObject: films)))
        let index = StickerSearchIndex(
            core: StickerCatalogueCore(moods: ["joie", "tendresse", "cool"], stickers: stickers), documents: documents)
        return StickerCatalogueSource(index: index, films: filmIndex, language: language)
    }

    // MARK: - Les Mee de l'épreuve

    private func mee(_ id: String, _ emoji: String, _ intent: MeeSticker.Intent) -> MeeSticker {
        MeeSticker(id: id, tab: .mee, intent: intent, title: id, emoji: emoji, animated: false)
    }

    private var catalog: [MeeSticker] {
        [mee("coucou", "👋", .bonjour), mee("gateau", "🎂", .fete), mee("fete", "🥳", .fete),
         mee("danse", "💃", .fete), mee("rose", "🌹", .amour)]
    }

    private let order: [MeeSticker.Intent] = [.bonjour, .amour, .fete]

    private func shelf(_ text: String, recents: [StickerUsageEntry] = [], favorites: [StickerUsageEntry] = [],
                       catalogue: StickerCatalogueSource?) -> [ComposerStickerShelf.Section] {
        ComposerStickerShelf.sections(reading: ComposerTextReading(text: text), recents: recents, favorites: favorites,
                                      catalog: catalog, intentOrder: order, catalogue: catalogue)
    }

    private func section(_ filter: ComposerStickerShelf.Filter,
                         in sections: [ComposerStickerShelf.Section]) -> ComposerStickerShelf.Section? {
        sections.first { $0.filter == filter }
    }

    // MARK: - Récents et favoris

    func test_sections_recentCatalogueSticker_isServedAmongTheMee_inThePaletteOrder() throws {
        let recents: [StickerUsageEntry] = [
            .catalogue(templateId: Self.tkt.templateId), .mee(catalog[4]), .catalogue(templateId: Self.bravo.templateId),
        ]

        let served = try XCTUnwrap(section(.recents, in: shelf("", recents: recents, catalogue: try Self.source())))

        XCTAssertEqual(served.items.map(\.id), ["cat.fait-main.jeune-tkt", "rose", "cat.fait-main.bravo-main"])
        XCTAssertEqual(served.stickers.map(\.id), ["rose"], "la lecture Mee de la section garde les seuls Mee")
    }

    func test_sections_favouriteCatalogueSticker_isServed_withItsTitleInTheInterfaceLanguage() throws {
        let favorites: [StickerUsageEntry] = [.catalogue(templateId: Self.bravo.templateId)]
        let english = try Self.source(language: "en", documents: [Self.english, Self.french])

        let served = try XCTUnwrap(section(.favorites, in: shelf("", favorites: favorites, catalogue: english)))

        XCTAssertEqual(served.items, [.catalogue(Self.bravo, title: "Well done")])
        XCTAssertEqual(ComposerStickerShelfCopy.label(served.items[0]), "Well done")
    }

    func test_sections_catalogueStickerThisBuildCannotDraw_isIgnored_neverServedBlank() throws {
        let recents: [StickerUsageEntry] = [
            .catalogue(templateId: Self.sansFilm.templateId),
            .catalogue(templateId: Self.calinEntier.templateId),
            .catalogue(templateId: "cat.fait-main.parti-du-catalogue"),
            .catalogue(templateId: "pas-un-gabarit"),
        ]

        let sections = shelf("", recents: recents, catalogue: try Self.source())

        XCTAssertNil(section(.recents, in: sections),
                     "sans film, entier d'un duo, ou parti du catalogue : rien à dessiner, donc pas de section")
    }

    func test_sections_beforeTheCatalogueIsRead_serveTheMeeOnly() {
        let recents: [StickerUsageEntry] = [.catalogue(templateId: Self.tkt.templateId), .mee(catalog[4])]

        let served = section(.recents, in: shelf("", recents: recents, catalogue: nil))

        XCTAssertEqual(served?.items.map(\.id), ["rose"])
        XCTAssertNil(section(.recents, in: shelf("", recents: [recents[0]], catalogue: nil)))
    }

    // MARK: - Ce que le sens du texte appelle

    func test_sections_aWordThatMeansACatalogueSticker_opensSuggested_evenWithoutAnyMee() throws {
        let sections = shelf("bravo à toi", catalogue: try Self.source())

        let suggested = try XCTUnwrap(sections.first)
        XCTAssertEqual(suggested.filter, .suggested)
        XCTAssertEqual(suggested.items.map(\.id), ["cat.fait-main.bravo-main"], "le sticker sans film n'est pas proposé")
        XCTAssertNil(suggested.word, "le mot affiché est celui qui appelle un Mee ; sans Mee, le titre reste « Suggérés »")
        XCTAssertNil(section(.suggested, in: shelf("bravo à toi", catalogue: nil)))
    }

    func test_sections_suggested_keepsTheMeeOfTheText_first_andAddsTheCatalogue() throws {
        let text = "Bon anniversaire, bravo !"
        let alone = try XCTUnwrap(section(.suggested, in: shelf(text, catalogue: nil)))

        let suggested = try XCTUnwrap(section(.suggested, in: shelf(text, catalogue: try Self.source())))

        XCTAssertEqual(suggested.items.first?.id, "gateau")
        XCTAssertEqual(suggested.word, alone.word)
        XCTAssertEqual(suggested.stickers, alone.stickers, "les Mee gardent leur ordre")
        XCTAssertTrue(suggested.items.map(\.id).contains("cat.fait-main.bravo-main"))
        XCTAssertEqual(suggested.items.count, alone.items.count + 1)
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
    }

    // MARK: - L'état que le panneau sert

    func test_drawerState_serving_readsThePaletteAgain_andServesTheCatalogue() throws {
        let defaults = try XCTUnwrap(UserDefaults(suiteName: "test.\(UUID().uuidString)"))
        let usage = StickerUsageStore(defaults: defaults, accountChanges: Just(nil).eraseToAnyPublisher())
        let state = ComposerStickerDrawerState(reading: ComposerTextReading(text: ""), pick: nil, chosen: nil,
                                               usage: usage) { _ in }
        XCTAssertNil(section(.recents, in: state.sections))

        usage.noteUse(.catalogue(templateId: Self.tkt.templateId))
        let served = state.serving(try Self.source())

        XCTAssertEqual(section(.recents, in: served.sections)?.items.map(\.id), ["cat.fait-main.jeune-tkt"])
        XCTAssertEqual(served.filter, .recents, "la première section servie ouvre le panneau")
        XCTAssertNil(section(.recents, in: state.serving(nil).sections),
                     "tant que le catalogue n'est pas lu, son sticker ne se dessine pas")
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
