import XCTest
import MeeshyUI
@testable import MeeshySDK
@testable import Meeshy

/// **#22810 — ce que la page « Meeshy » de la feuille de stickers offre, et dans quel ordre.**
///
/// La page n'offre que ce que ce binaire sait dessiner : un dessin du catalogue qui a son film, jamais un Mee
/// (la feuille a déjà ses pages) ni le sticker entier d'un duo (il n'existe que par ses deux moitiés). Elle pose,
/// dans l'ordre, ce qui complète une moitié ouverte, ce que le message en cours appelle, puis la série choisie.
/// Sa RECHERCHE, elle, trouve aussi les Mee que ce binaire redessine (#22958).
@MainActor
final class StickerCatalogueListingTests: XCTestCase {

    // MARK: - Le catalogue de l'épreuve

    private static let calinA = StickerCatalogueEntry(
        id: "animes.duo-calin-a", pack: "meeshy-animes", title: "Câlin ?", mood: "tendresse", category: "duo",
        keywords: ["câlin"], duo: StickerCatalogueDuo(key: "calin", role: .a))
    private static let calinB = StickerCatalogueEntry(
        id: "animes.duo-calin-b", pack: "meeshy-animes", title: "Câlin !", mood: "tendresse", category: "duo",
        keywords: ["câlin"], duo: StickerCatalogueDuo(key: "calin", role: .b))
    private static let calinEntier = StickerCatalogueEntry(
        id: "animes.duo-calin", pack: "meeshy-animes", title: "Câlin", mood: "tendresse", category: "duo",
        keywords: ["câlin"], duo: StickerCatalogueDuo(key: "calin", role: .fusion))
    private static let rebours = StickerCatalogueEntry(
        id: "animes.rebours-trois", pack: "meeshy-animes", title: "Trois", mood: "joie", category: "rebours",
        keywords: ["compte à rebours"])
    private static let tkt = StickerCatalogueEntry(
        id: "fait-main.jeune-tkt", pack: "meeshy-fait-main", title: "TKT", mood: "cool", category: "jeune",
        keywords: ["tkt"])
    private static let bravo = StickerCatalogueEntry(
        id: "fait-main.bravo-main", pack: "meeshy-fait-main", title: "Bravo", mood: "joie", category: "felicitations",
        keywords: ["bravo"])
    private static let sansFilm = StickerCatalogueEntry(
        id: "fait-main.sans-film", pack: "meeshy-fait-main", title: "Chapeau", mood: "joie", category: "divers",
        keywords: ["bravo"])
    private static let coucou = StickerCatalogueEntry(
        id: "mee.mee-coucou", pack: "mee", title: "Coucou", mood: "salut", category: "bonjour",
        keywords: ["coucou"], emoji: "👋", render: .mee)
    private static let merci = StickerCatalogueEntry(
        id: "v1.vieux-merci", pack: "meeshy-v1", title: "Merci", mood: "merci", category: "merci",
        keywords: ["merci"])

    private static let stickers = [calinA, calinB, calinEntier, rebours, tkt, bravo, sansFilm, coucou, merci]
    private static let filmed = [calinA, calinB, calinEntier, rebours, tkt, bravo, merci]
    private static let moods = ["joie", "salut", "tendresse", "cool", "merci"]

    private static let french = StickerCatalogueLanguageDocument(
        lang: "fr",
        moods: ["joie": .init(label: "Joie", words: ["youpi"])],
        packs: ["meeshy-animes": .init(name: "Animés", description: "Les stickers qui bougent")])
    private static let english = StickerCatalogueLanguageDocument(
        lang: "en",
        moods: ["joie": .init(label: "Joy", words: [])],
        packs: ["meeshy-animes": .init(name: "Animated", description: "Stickers that move")],
        titles: ["fait-main.bravo-main": "Well done"])

    private static func index(
        _ stickers: [StickerCatalogueEntry] = stickers,
        documents: [StickerCatalogueLanguageDocument] = [french]
    ) -> StickerSearchIndex {
        StickerSearchIndex(core: StickerCatalogueCore(moods: moods, stickers: stickers), documents: documents)
    }

    private static func films(of entries: [StickerCatalogueEntry]) throws -> StickerFilmIndex {
        let rows = entries.reduce(into: [String: [String: [Any]]]()) { rows, entry in
            let parts = entry.id.split(separator: ".").map(String.init)
            rows[parts[0], default: [:]][parts[1]] = ["abcdef12", 0, "0123456789abcdef"]
        }
        let index: [String: Any] = ["version": 1, "fps": 30, "films": rows]
        let data = try JSONSerialization.data(withJSONObject: index)
        return try XCTUnwrap(StickerFilmIndex(data: data))
    }

    private static func source(
        language: String = "fr",
        documents: [StickerCatalogueLanguageDocument] = [french],
        stickers: [StickerCatalogueEntry] = stickers,
        redrawn: [MeeSticker] = []
    ) throws -> StickerCatalogueSource {
        StickerCatalogueSource(
            index: index(stickers, documents: documents), films: try films(of: filmed), language: language,
            mee: { templateId in redrawn.first { $0.templateId == templateId } })
    }

    private static func ids(_ entries: [StickerCatalogueEntry]) -> [String] {
        entries.map(\.id)
    }

    // MARK: - Ce que la page offre

    func test_source_offersOnlyDrawnStickersThatHaveAFilm() throws {
        let source = try Self.source()

        XCTAssertEqual(
            Self.ids(source.offered),
            ["animes.duo-calin-a", "animes.duo-calin-b", "animes.rebours-trois", "fait-main.jeune-tkt",
             "fait-main.bravo-main", "v1.vieux-merci"],
            "dans l'ordre du catalogue ; ni le sticker sans film, ni le Mee, ni le sticker entier du duo")
        XCTAssertEqual(source.offeredIds, Set(Self.ids(source.offered)))
    }

    func test_offers_theWholeStickerOfADuo_isNeverOffered_evenWithItsFilm() throws {
        let films = try Self.films(of: Self.filmed)

        XCTAssertTrue(films.hasFilm(templateId: Self.calinEntier.templateId))
        XCTAssertFalse(StickerCatalogueSource.offers(Self.calinEntier, films: films))
        XCTAssertTrue(StickerCatalogueSource.offers(Self.calinA, films: films))
        XCTAssertFalse(StickerCatalogueSource.offers(Self.sansFilm, films: films))
        XCTAssertFalse(StickerCatalogueSource.offers(Self.coucou, films: films))
    }

    func test_source_listsSeriesInSheetOrder_andOnlyThoseWithAnOfferedSticker() throws {
        let source = try Self.source()

        XCTAssertEqual(source.packs.map(\.slug), ["meeshy-animes", "meeshy-fait-main", "meeshy-v1"])
        XCTAssertEqual(source.packs.last?.stage, .archive)
    }

    func test_source_listsMoodsInCatalogueOrder_andOnlyThoseWithAnOfferedSticker() throws {
        let source = try Self.source()

        XCTAssertEqual(source.moods, ["joie", "tendresse", "cool", "merci"], "« salut » n'a qu'un Mee : pas de puce")
    }

    // MARK: - Les noms, dans la langue du lecteur

    func test_names_areReadInTheReadersLanguage_withTheKeyAsFallback() throws {
        let source = try Self.source(language: "en-US", documents: [Self.english, Self.french])

        XCTAssertEqual(source.title(of: Self.bravo), "Well done")
        XCTAssertEqual(source.title(of: Self.tkt), "TKT", "sans titre traduit, le titre du catalogue")
        XCTAssertEqual(source.moodLabel("joie"), "Joy")
        XCTAssertEqual(source.moodLabel("cool"), "cool", "sans libellé, la clé de l'humeur")
        XCTAssertEqual(source.packName("meeshy-animes"), "Animated")
        XCTAssertEqual(source.packName("meeshy-v1"), "meeshy-v1", "sans nom, la clé de la série")
    }

    func test_names_aLanguageTheCatalogueDoesNotSpeak_readsEnglish() throws {
        let source = try Self.source(language: "ja", documents: [Self.english, Self.french])

        XCTAssertEqual(source.title(of: Self.bravo), "Well done")
    }

    func test_names_whenTheReadersDocumentIsMissing_readTheFirstDocumentRead() throws {
        let source = try Self.source(language: "de", documents: [Self.french])

        XCTAssertEqual(source.title(of: Self.bravo), "Bravo")
        XCTAssertEqual(source.moodLabel("joie"), "Joie")
        XCTAssertEqual(source.packName("meeshy-animes"), "Animés")
    }

    // MARK: - La série et l'humeur choisies

    func test_openingFilter_isTheFirstOfferedSeries() throws {
        let source = try Self.source()

        XCTAssertEqual(
            StickerCatalogueListing.openingFilter(for: source),
            StickerCatalogueListing.Filter(pack: "meeshy-animes", mood: nil))
    }

    func test_make_filtersBySeries_byMood_andByBoth() throws {
        let source = try Self.source()
        let listed = { (pack: String?, mood: String?) in
            Self.ids(StickerCatalogueListing.make(
                source: source, query: "", draft: "", filter: .init(pack: pack, mood: mood), completing: []).listed)
        }

        XCTAssertEqual(listed("meeshy-fait-main", nil), ["fait-main.jeune-tkt", "fait-main.bravo-main"])
        XCTAssertEqual(listed(nil, "joie"), ["animes.rebours-trois", "fait-main.bravo-main"])
        XCTAssertEqual(listed("meeshy-animes", "tendresse"), ["animes.duo-calin-a", "animes.duo-calin-b"])
        XCTAssertEqual(listed("meeshy-v1", "joie"), [])
        XCTAssertEqual(listed(nil, nil), Self.ids(source.offered))
    }

    // MARK: - La recherche

    func test_make_search_crossesEverySeries_andKeepsOnlyWhatIsOffered() throws {
        let source = try Self.source()

        let found = StickerCatalogueListing.make(
            source: source, query: " bravo ", draft: "merci beaucoup",
            filter: .init(pack: "meeshy-animes", mood: nil), completing: [])

        XCTAssertTrue(found.isSearching)
        XCTAssertEqual(Self.ids(found.listed), ["fait-main.bravo-main"], "hors de la série choisie, et sans le sticker sans film")
        XCTAssertEqual(found.suggested, [], "pendant une recherche, le message en cours ne propose rien")
    }

    func test_make_search_neverReturnsTheWholeStickerOfADuo() throws {
        let source = try Self.source()

        let found = StickerCatalogueListing.make(
            source: source, query: "câlin", draft: "", filter: .init(pack: nil, mood: nil), completing: [])

        XCTAssertEqual(Self.ids(found.listed), ["animes.duo-calin-a", "animes.duo-calin-b"])
    }

    func test_make_aBlankQuery_isNotASearch() throws {
        let source = try Self.source()

        let listing = StickerCatalogueListing.make(
            source: source, query: "  \n", draft: "", filter: .init(pack: "meeshy-v1", mood: nil), completing: [])

        XCTAssertFalse(listing.isSearching)
        XCTAssertEqual(Self.ids(listing.listed), ["v1.vieux-merci"])
    }

    // MARK: - Ce que le message en cours appelle

    func test_make_suggestsWhatTheDraftCallsFor_amongOfferedStickers() throws {
        let source = try Self.source()

        let listing = StickerCatalogueListing.make(
            source: source, query: "", draft: "bravo à toi", filter: .init(pack: "meeshy-v1", mood: nil), completing: [])

        XCTAssertEqual(Self.ids(listing.suggested), ["fait-main.bravo-main"])
        XCTAssertEqual(Self.ids(listing.listed), ["v1.vieux-merci"], "la série choisie reste listée sous les propositions")
    }

    func test_make_anEmptyDraft_suggestsNothing() throws {
        let source = try Self.source()

        let listing = StickerCatalogueListing.make(
            source: source, query: "", draft: "   ", filter: .init(pack: nil, mood: nil), completing: [])

        XCTAssertEqual(listing.suggested, [])
    }

    func test_make_aStickerAlreadyShownAsAComplement_isNotSuggestedTwice() throws {
        let source = try Self.source()

        let listing = StickerCatalogueListing.make(
            source: source, query: "", draft: "câlin", filter: .init(pack: nil, mood: nil),
            completing: [Self.calinB.templateId])

        XCTAssertEqual(Self.ids(listing.complements), ["animes.duo-calin-b"])
        XCTAssertEqual(Self.ids(listing.suggested), ["animes.duo-calin-a"])
    }

    func test_make_suggestionsStopAtEight() throws {
        let many = (0..<10).map { rank in
            StickerCatalogueEntry(
                id: "fait-main.super-\(rank)", pack: "meeshy-fait-main", title: "Sticker \(rank)", mood: "joie",
                category: "categorie-\(rank)", keywords: ["super"])
        }
        let source = StickerCatalogueSource(
            index: Self.index(many), films: try Self.films(of: many), language: "fr")

        let listing = StickerCatalogueListing.make(
            source: source, query: "", draft: "super", filter: .init(pack: nil, mood: nil), completing: [])

        XCTAssertEqual(Self.ids(listing.suggested), Self.ids(Array(many.prefix(StickerCatalogueListing.suggestionLimit))))
        XCTAssertEqual(StickerCatalogueListing.suggestionLimit, 8)
    }

    // MARK: - Ce qui complète une moitié ouverte

    func test_make_complementsKeepTheOrderTheyAreGiven_notTheCatalogueOrder() throws {
        let source = try Self.source()

        let listing = StickerCatalogueListing.make(
            source: source, query: "", draft: "", filter: .init(pack: nil, mood: nil),
            completing: [Self.tkt.templateId, Self.calinB.templateId])

        XCTAssertEqual(Self.ids(listing.complements), ["fait-main.jeune-tkt", "animes.duo-calin-b"])
    }

    func test_make_complementsSkipWhatThisPageCannotOffer() throws {
        let source = try Self.source()

        let listing = StickerCatalogueListing.make(
            source: source, query: "", draft: "", filter: .init(pack: nil, mood: nil),
            completing: ["pack.ours.calin-ours", Self.sansFilm.templateId, Self.calinEntier.templateId, Self.calinB.templateId])

        XCTAssertEqual(
            Self.ids(listing.complements), ["animes.duo-calin-b"],
            "un sticker de créateur inconnu du catalogue, un sticker sans film et un sticker entier ne se posent pas")
    }

    func test_make_complementsStayOnTop_duringASearch() throws {
        let source = try Self.source()

        let found = StickerCatalogueListing.make(
            source: source, query: "merci", draft: "", filter: .init(pack: nil, mood: nil),
            completing: [Self.calinB.templateId])

        XCTAssertEqual(Self.ids(found.complements), ["animes.duo-calin-b"])
        XCTAssertEqual(Self.ids(found.listed), ["v1.vieux-merci"])
    }

    // MARK: - La recherche trouve aussi les Mee (#22958)

    private static let meeCoucou = MeeSticker(
        id: "mee-coucou", tab: .mee, intent: .bonjour, title: "Coucou", emoji: "👋", animated: true)
    private static let meeBravo = MeeSticker(
        id: "mee-bravo", tab: .mee, intent: .fete, title: "Bravo", emoji: "👏", animated: true)
    /// Le même Mee, rangé une seconde fois par le catalogue dans la série des duos.
    private static let coucouEncore = StickerCatalogueEntry(
        id: "mee-et-meo.mee-coucou", pack: "mee-et-meo", title: "Coucou", mood: "salut", category: "bonjour",
        keywords: ["coucou"], emoji: "👋", render: .mee)
    private static let bravoDeMee = StickerCatalogueEntry(
        id: "mee.mee-bravo", pack: "mee", title: "Bravo", mood: "joie", category: "felicitations",
        keywords: ["bravo"], emoji: "👏", render: .mee)

    /// Les Mee que le binaire de l'épreuve redessine.
    private static let redrawn = [meeCoucou, meeBravo]

    private static func search(
        _ query: String, in source: StickerCatalogueSource, offersMee: Bool
    ) -> StickerCatalogueListing {
        StickerCatalogueListing.make(
            source: source, query: query, draft: "", filter: .init(pack: nil, mood: nil), completing: [],
            offersMee: offersMee)
    }

    func test_source_knowsTheMeeThisBinaryRedraws_withoutOfferingThemToBrowse() throws {
        let source = try Self.source(redrawn: Self.redrawn)

        XCTAssertEqual(source.mee, ["mee.mee-coucou": Self.meeCoucou])
        XCTAssertFalse(source.offeredIds.contains("mee.mee-coucou"), "un Mee ne se parcourt pas ici : la feuille a ses pages")
    }

    func test_make_search_whereThePageSendsMee_alsoFindsTheMeeThatAnswer() throws {
        let source = try Self.source(redrawn: Self.redrawn)

        let found = Self.search("coucou", in: source, offersMee: true)

        XCTAssertEqual(Self.ids(found.listed), ["mee.mee-coucou"])
    }

    func test_make_search_whereThePageCannotSendAMee_leavesThemOut() throws {
        let source = try Self.source(redrawn: Self.redrawn)

        let found = StickerCatalogueListing.make(
            source: source, query: "coucou", draft: "", filter: .init(pack: nil, mood: nil), completing: [])

        XCTAssertEqual(found.listed, [], "une case qu'on ne peut pas envoyer n'existe pas")
    }

    func test_make_search_aMeeThisBinaryDoesNotRedraw_isNotFound() throws {
        let source = try Self.source()

        XCTAssertEqual(Self.search("coucou", in: source, offersMee: true).listed, [])
    }

    func test_make_search_theSameMeeRangedTwice_showsOnce() throws {
        let source = try Self.source(stickers: Self.stickers + [Self.coucouEncore], redrawn: Self.redrawn)

        let found = Self.search("coucou", in: source, offersMee: true)

        XCTAssertEqual(found.listed.compactMap { source.mee[$0.id]?.id }, ["mee-coucou"])
        XCTAssertEqual(found.listed.count, 1)
    }

    func test_make_search_mixesDrawingsAndMee_inTheOrderOfTheSearch() throws {
        let source = try Self.source(stickers: Self.stickers + [Self.bravoDeMee], redrawn: Self.redrawn)
        let ranked = source.index.search("bravo", options: StickerQueryOptions(limit: StickerCatalogueListing.searchLimit))
            .map(\.entry.id)
            .filter { $0 != Self.sansFilm.id }

        let found = Self.search("bravo", in: source, offersMee: true)

        XCTAssertEqual(
            Array(Self.ids(found.listed).prefix(2)), ["fait-main.bravo-main", "mee.mee-bravo"],
            "le dessin et le Mee qui portent le mot mènent ; trois « bravo » d'une même humeur en font un mot d'humeur, et les stickers de cette humeur suivent derrière")
        XCTAssertEqual(Self.ids(found.listed), ranked, "le dessin et le Mee gardent le rang que la recherche leur donne")
    }

    func test_make_withoutASearch_neverListsAMee_evenWhereThePageSendsThem() throws {
        let source = try Self.source(redrawn: Self.redrawn)

        let listing = StickerCatalogueListing.make(
            source: source, query: "", draft: "coucou", filter: .init(pack: nil, mood: nil), completing: [],
            offersMee: true)

        XCTAssertFalse(Self.ids(listing.listed + listing.suggested).contains("mee.mee-coucou"))
    }

    // MARK: - Le signe d'une moitié

    func test_playsInPair_onlyAHalfCallsForAnotherSticker() {
        XCTAssertTrue(StickerCatalogueListing.playsInPair(Self.calinA))
        XCTAssertTrue(StickerCatalogueListing.playsInPair(Self.calinB))
        XCTAssertFalse(StickerCatalogueListing.playsInPair(Self.calinEntier), "le sticker entier n'appelle personne")
        XCTAssertFalse(StickerCatalogueListing.playsInPair(Self.tkt))
    }

    // MARK: - Les rangées

    func test_rows_cutTheListInRowsOfTheGivenWidth() {
        let entries = Array(Self.stickers.prefix(7))

        let rows = StickerCatalogueListing.rows(entries, columns: 3)

        XCTAssertEqual(rows.map(\.count), [3, 3, 1])
        XCTAssertEqual(rows.flatMap { $0 }, entries, "aucun sticker perdu, aucun déplacé")
    }

    func test_rows_aWidthOfZero_stillShowsEverySticker() {
        let entries = Array(Self.stickers.prefix(2))

        XCTAssertEqual(StickerCatalogueListing.rows(entries, columns: 0).map(\.count), [1, 1])
        XCTAssertEqual(StickerCatalogueListing.rows([], columns: 3).count, 0)
    }

    // MARK: - La lecture

    func test_load_readsTheCatalogueInTheReadersLanguages_andTheFilmIndex() async throws {
        let catalogue = MockStickerCatalogueStore(index: Self.index())
        let films = MockStickerFilmIndex(index: try Self.films(of: Self.filmed))

        let source = await StickerCatalogueSource.load(catalogue: catalogue, films: films, language: "es-MX")

        XCTAssertEqual(source?.offered.count, 6)
        let asked = await catalogue.requestedLanguages
        XCTAssertEqual(asked, [["es", "fr", "en"]], "la langue du lecteur, puis celle des clés, puis l'anglais")
        let filmReads = await films.readCount
        XCTAssertEqual(filmReads, 1)
    }

    func test_load_withoutACatalogue_givesNothing() async throws {
        let catalogue = MockStickerCatalogueStore(index: nil)
        let films = MockStickerFilmIndex(index: try Self.films(of: Self.filmed))

        let source = await StickerCatalogueSource.load(catalogue: catalogue, films: films, language: "fr")

        XCTAssertNil(source)
    }

    func test_load_withoutTheFilmIndex_givesNothing() async {
        let catalogue = MockStickerCatalogueStore(index: Self.index())
        let films = MockStickerFilmIndex(index: nil)

        let source = await StickerCatalogueSource.load(catalogue: catalogue, films: films, language: "fr")

        XCTAssertNil(source, "sans l'index des films, on ne sait pas ce qui se dessine : la page propose de réessayer")
    }
}

private actor MockStickerCatalogueStore: StickerCatalogueStoreProviding {
    private let index: StickerSearchIndex?
    private(set) var requestedLanguages: [[String]] = []

    init(index: StickerSearchIndex?) {
        self.index = index
    }

    func catalogue(languages: [String]) async -> StickerCatalogue? {
        nil
    }

    func searchIndex(languages: [String]) async -> StickerSearchIndex? {
        requestedLanguages.append(languages)
        return index
    }
}

private actor MockStickerFilmIndex: StickerFilmIndexProviding {
    private let index: StickerFilmIndex?
    private(set) var readCount = 0

    init(index: StickerFilmIndex?) {
        self.index = index
    }

    func filmIndex() async -> StickerFilmIndex? {
        readCount += 1
        return index
    }
}

/// **#22995 — l'image d'un sticker écrit part dans la langue de l'expéditeur.**
@MainActor
final class StickerCatalogueFilmStillsLanguageTests: XCTestCase {

    private actor RecordingFilmStore: StickerFilmStoreProviding {
        private(set) var asked: [[String]] = []

        func film(forTemplateId templateId: String?) async -> StickerFilmFile? { nil }

        func film(forTemplateId templateId: String?, readerLanguages: [String]) async -> StickerFilmFile? {
            asked.append(readerLanguages)
            return nil
        }
    }

    func test_image_writtenSticker_asksTheFilmInTheSendersLanguages() async {
        let store = RecordingFilmStore()
        let stills = StickerCatalogueFilmStills(store: store, readerLanguages: { ["de", "fr"] })
        let entry = StickerCatalogueEntry(
            id: "moqueurs.mdr-bd", pack: "meeshy-moqueurs", title: "MDR", mood: "rire", category: "mort-de-rire",
            keywords: ["mdr"])

        let image = await stills.image(of: entry)

        XCTAssertNil(image)
        let asked = await store.asked
        XCTAssertEqual(asked, [["de", "fr"]])
    }
}
