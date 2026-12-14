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
        filmed: [StickerCatalogueEntry] = filmed,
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

    // MARK: - Ce que le moment appelle quand le texte n'appelle rien (#23125)

    private static func face(_ id: String, _ title: String, _ moment: StickerMomentFace) -> StickerCatalogueEntry {
        StickerCatalogueEntry(id: id, pack: "meeshy-calendrier", title: title, mood: "defi", category: "jour",
                              keywords: [title.lowercased()], instantData: "date", moment: moment)
    }

    private static let mardi = face("calendrier.jour-mardi", "Mardi", .jour(2))
    private static let matin = face("calendrier.moment-matin", "Le matin", .moment(.matin))
    private static let huitHeures = face("calendrier.heure-8", "Huit heures pile", .heure(8))
    private static let decembre = face("calendrier.mois-decembre", "Décembre", .mois(12))
    private static let hiver = face("calendrier.saison-hiver", "Hiver", .saison(.hiver))
    private static let ete = face("calendrier.saison-ete", "Été", .saison(.ete))
    private static let noel = face("meteo-fetes.evenement-noel", "Joyeux Noël", .fete("12-25"))
    private static let pluie = face("meteo-fetes.meteo-pluie", "Il pleut", .meteo(.pluie))
    private static let vendredi = face("calendrier.jour-vendredi", "Vendredi", .jour(5))
    private static let faces = [mardi, matin, huitHeures, decembre, hiver, ete, noel, pluie, vendredi]

    private static func faced(filmed: [StickerCatalogueEntry] = faces) throws -> StickerCatalogueSource {
        try source(stickers: stickers + faces, filmed: Self.filmed + filmed)
    }

    private static func moment(_ iso: String, in zone: String = "Europe/Paris") throws -> StickerMomentReading {
        let date = try XCTUnwrap(ISO8601DateFormatter().date(from: iso))
        return ComposerStickerShelf.momentNow(at: date, in: try XCTUnwrap(TimeZone(identifier: zone)))
    }

    private static let tuesdayMorning = "2026-12-08T07:10:00Z"

    func test_suggested_whenTheTextCallsNothing_servesTheMoment_andNeverTheWeather() throws {
        let served = try XCTUnwrap(ComposerStickerShelf.suggested(
            reading: ComposerTextReading(text: ""), catalog: catalog, catalogue: try Self.faced(),
            moment: try Self.moment(Self.tuesdayMorning)))

        XCTAssertEqual(served.items.map(\.id), ["cat.calendrier.jour-mardi", "cat.calendrier.moment-matin",
                                                "cat.calendrier.heure-8", "cat.calendrier.mois-decembre",
                                                "cat.calendrier.saison-hiver"])
        XCTAssertFalse(served.fromText)
        XCTAssertNil(served.word)
    }

    func test_suggested_onChristmasNight_putsTheFeastFirst() throws {
        let served = try XCTUnwrap(ComposerStickerShelf.suggested(
            reading: ComposerTextReading(text: ""), catalog: catalog, catalogue: try Self.faced(),
            moment: try Self.moment("2026-12-24T23:40:00Z")))

        XCTAssertEqual(served.items.first?.id, "cat.meteo-fetes.evenement-noel")
        XCTAssertTrue(served.items.map(\.id).contains("cat.calendrier.jour-vendredi"))
    }

    func test_suggested_inTheSouthernHemisphere_servesSummerInDecember() throws {
        let served = try XCTUnwrap(ComposerStickerShelf.suggested(
            reading: ComposerTextReading(text: ""), catalog: catalog, catalogue: try Self.faced(),
            moment: try Self.moment(Self.tuesdayMorning, in: "Australia/Sydney")))

        XCTAssertTrue(served.items.map(\.id).contains("cat.calendrier.saison-ete"))
        XCTAssertFalse(served.items.map(\.id).contains("cat.calendrier.saison-hiver"))
    }

    func test_suggested_whenTheTextCalls_theTextKeepsSuggested() throws {
        let served = try XCTUnwrap(ComposerStickerShelf.suggested(
            reading: ComposerTextReading(text: "bravo à toi"), catalog: catalog, catalogue: try Self.faced(),
            moment: try Self.moment(Self.tuesdayMorning)))

        XCTAssertTrue(served.fromText)
        XCTAssertEqual(served.items.map(\.id), ["cat.fait-main.bravo-main"])
    }

    func test_suggested_aMomentFaceThisBuildCannotDraw_isNotServed() throws {
        let served = try XCTUnwrap(ComposerStickerShelf.suggested(
            reading: ComposerTextReading(text: ""), catalog: catalog,
            catalogue: try Self.faced(filmed: Self.faces.filter { $0.id != Self.mardi.id }),
            moment: try Self.moment(Self.tuesdayMorning)))

        XCTAssertFalse(served.items.map(\.id).contains("cat.calendrier.jour-mardi"))
        XCTAssertNil(ComposerStickerShelf.suggested(reading: ComposerTextReading(text: ""), catalog: catalog,
                                                    catalogue: nil, moment: try Self.moment(Self.tuesdayMorning)),
                     "sans catalogue lu, le moment n'appelle rien")
    }

    func test_drawerState_withoutTextOrRecents_opensOnTheMoment_andRecentsKeepTheirPlace() throws {
        let defaults = try XCTUnwrap(UserDefaults(suiteName: "test.\(UUID().uuidString)"))
        let usage = StickerUsageStore(defaults: defaults, accountChanges: Just(nil).eraseToAnyPublisher())
        let moment = try Self.moment(Self.tuesdayMorning)
        let state = ComposerStickerDrawerState(reading: ComposerTextReading(text: ""), pick: nil, chosen: nil,
                                               usage: usage, catalogue: try Self.faced(), moment: moment) { _ in }

        XCTAssertEqual(state.chips.first, .suggested)
        XCTAssertEqual(state.chip, .suggested, "sans Récents, le moment ouvre la vue plutôt que Normal")
        XCTAssertFalse(state.host(accent: .red).suggestedFromText)

        usage.noteUse(.catalogue(templateId: Self.tkt.templateId))
        XCTAssertEqual(state.serving(try Self.faced()).chip, .recents, "le moment ne prend pas la place de Récents")
    }

    func test_sheetHost_withoutDraft_servesTheMoment_withoutOpeningOnIt() throws {
        let moment = try Self.moment(Self.tuesdayMorning)
        let quiet = MeeshyStickerSheet.host(draft: "", catalogue: try Self.faced(), accent: .red, moment: moment)
        let typed = MeeshyStickerSheet.host(draft: "bravo", catalogue: try Self.faced(), accent: .red, moment: moment)

        XCTAssertEqual(quiet.suggested.first, .catalogue(Self.mardi))
        XCTAssertFalse(quiet.suggestedFromText)
        XCTAssertTrue(typed.suggestedFromText)
    }

    // MARK: - Le message de la zone de saisie (#23188)

    func test_sheetHost_andDrawerState_handTheDraftToTheInstantMessage() throws {
        let moment = try Self.moment(Self.tuesdayMorning)
        let sheet = MeeshyStickerSheet.host(draft: "On se voit ce soir", catalogue: nil, accent: .red, moment: moment)
        let drawer = ComposerStickerDrawerState(reading: ComposerTextReading(text: "Bravo à toi"), pick: nil, chosen: nil,
                                                moment: moment) { _ in }

        XCTAssertEqual(sheet.draft, "On se voit ce soir", "le champ Message des Instants montre la zone de saisie")
        XCTAssertEqual(drawer.host(accent: .red).draft, "Bravo à toi", "et le suit à chaque frappe, dans le panneau")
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

        XCTAssertEqual(served.chips, [.suggested, .recents, .normal, .duo], "les Instants ont quitté les puces : l’appui long les ouvre (#23220)")
        XCTAssertEqual(served.chip, .recents, "sans sticker tiré du texte, Récents ouvre le panneau")
        XCTAssertEqual(served.host(accent: .red).suggested.map(\.id), ["cat:fait-main.jeune-tkt"])
    }

    // MARK: - Le sticker de la barre ouvre SA section, puis ses semblables (#23097)

    private static let meeBravo = MeeSticker(
        id: "mee-bravo", tab: .mee, intent: .fete, title: "Bravo", emoji: "👏", animated: true)
    private static let bravoDeMee = StickerCatalogueEntry(
        id: "mee.mee-bravo", pack: "mee", title: "Bravo", mood: "joie", category: "felicitations",
        keywords: ["bravo"], emoji: "👏", render: .mee)

    func test_suggested_barSticker_leadsTheSection_thenTheCatalogueStickersOfTheSameMeaning() throws {
        let source = try Self.source(stickers: Self.stickers + [Self.bravoDeMee], redrawn: [Self.meeBravo])
        let pick = ComposerStickerSuggestion.Pick(sticker: Self.meeBravo, origin: .recent)
        let served = try XCTUnwrap(ComposerStickerShelf.suggested(reading: ComposerTextReading(text: ""),
                                                                  catalog: catalog + [Self.meeBravo],
                                                                  catalogue: source, pick: pick))

        XCTAssertEqual(served.items.first, .mee(Self.meeBravo), "le sticker touché vient en premier")
        XCTAssertTrue(served.items.contains(.catalogue(Self.bravo, title: source.title(of: Self.bravo))),
                      "ses semblables du catalogue suivent, par ses mots-clés")
        XCTAssertTrue(served.stickers.map(\.id).contains("gateau"), "et les Mee de la même intention")
        XCTAssertEqual(served.items.count, Set(served.items).count)
    }

    // MARK: - Le catalogue gardé pour la session

    func test_catalogueHolder_refresh_keepsWhatItRead_whenARereadFails() async throws {
        let source = try Self.source()
        let answers = CatalogueAnswers([source, nil])
        let shop = PackShopStore.double(.installing(Array(Set(source.offered.map(\.pack)))))
        let sut = ComposerStickerCatalogue(read: { await answers.next() }, readInstants: { nil }, shop: shop,
                                           installedShelf: StickerShelfRefreshCounter())
        XCTAssertNil(sut.source)

        await sut.refresh()
        XCTAssertEqual(sut.source?.offeredIds, source.offeredIds)

        await sut.refresh()
        XCTAssertEqual(sut.source?.offeredIds, source.offeredIds, "une relecture qui échoue ne retire pas ce qui est lu")
        let reads = await answers.reads
        XCTAssertEqual(reads, 2)
    }

    // MARK: - Épingler un favori ne change pas de puce (#23326)

    func test_forgetsChoice_whenFavoritesLeaveTheOffer_pinningAgainKeepsThePanelWhereItWas() throws {
        let defaults = try XCTUnwrap(UserDefaults(suiteName: "test.\(UUID().uuidString)"))
        let usage = StickerUsageStore(defaults: defaults, accountChanges: Just(nil).eraseToAnyPublisher())
        let pinned = StickerUsageEntry.catalogue(templateId: Self.tkt.templateId)
        usage.noteUse(pinned)
        usage.toggleFavorite(pinned)
        var chosen: StickerFlatChip? = .favorites
        func state() -> ComposerStickerDrawerState {
            ComposerStickerDrawerState(reading: ComposerTextReading(text: ""), pick: nil, chosen: chosen,
                                       usage: usage) { chosen = $0 }
        }
        let onFavorites = state()
        XCTAssertEqual(onFavorites.chip, .favorites)

        usage.toggleFavorite(pinned)
        let fallenBack = state()
        XCTAssertEqual(fallenBack.chip, .recents, "sans favori, la vue retombe sur Récents")
        fallenBack.forgetsChoice(leaving: onFavorites.chips)

        usage.toggleFavorite(pinned)
        XCTAssertEqual(state().chip, .recents, "épingler depuis Récents laisse la vue sur Récents")
    }

    func test_forgetsChoice_keepsAChipNotYetServed() throws {
        let defaults = try XCTUnwrap(UserDefaults(suiteName: "test.\(UUID().uuidString)"))
        let usage = StickerUsageStore(defaults: defaults, accountChanges: Just(nil).eraseToAnyPublisher())
        var chosen: StickerFlatChip? = .suggested
        let state = ComposerStickerDrawerState(reading: ComposerTextReading(text: ""), pick: nil, chosen: chosen,
                                               usage: usage) { chosen = $0 }

        state.forgetsChoice(leaving: state.chips)

        XCTAssertEqual(chosen, .suggested, "Suggérés attend le catalogue, il ne s'oublie pas avant d'avoir été servi")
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
