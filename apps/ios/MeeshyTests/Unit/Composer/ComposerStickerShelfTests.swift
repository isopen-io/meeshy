import XCTest
import MeeshySDK
import MeeshyUI
@testable import Meeshy

/// **Écran 11 de la planche de la barre** (`vues/PanneauStickers.png`,
/// décision 4 du 2026-12-06) : l'onglet Stickers du panneau s'ouvre sur ses
/// filtres « Suggérés · Récents · Favoris · <intentions> », « Suggérés » actif
/// quand le texte appelle un sticker, une section « Suggérés pour « mot » »,
/// et le sticker de la barre encadré.
@MainActor
final class ComposerStickerShelfTests: XCTestCase {

    private func sticker(_ id: String, _ emoji: String, _ intent: MeeSticker.Intent) -> MeeSticker {
        MeeSticker(id: id, tab: .mee, intent: intent, title: id, emoji: emoji, animated: false)
    }

    private var catalog: [MeeSticker] {
        [sticker("coucou", "👋", .bonjour), sticker("gateau", "🎂", .fete), sticker("fete", "🥳", .fete),
         sticker("danse", "💃", .fete), sticker("rose", "🌹", .amour), sticker("bisou", "😘", .amour)]
    }

    private let order: [MeeSticker.Intent] = [.bonjour, .amour, .fete]

    private func shelf(_ text: String, recents: [StickerUsageEntry] = [], favorites: [StickerUsageEntry] = [])
        -> [ComposerStickerShelf.Section] {
        ComposerStickerShelf.sections(reading: ComposerTextReading(text: text), recents: recents, favorites: favorites,
                                      catalog: catalog, intentOrder: order)
    }

    func test_sections_texteAnniversaire_suggeresEnTete_avecLeMotEtLeGateauDAbord() throws {
        let first = try XCTUnwrap(shelf("Bon anniversaire Awa !").first)
        XCTAssertEqual(first.filter, .suggested)
        XCTAssertEqual(first.word, "anniversaire")
        XCTAssertEqual(first.stickers.first?.id, "gateau")
        XCTAssertTrue(first.stickers.map(\.id).contains("fete"))
    }

    /// La section se complète des voisins d'intention : la grille n'est pas une case seule.
    func test_sections_suggeres_completesParLIntentionDuSticker_sansDoublon() throws {
        let suggested = try XCTUnwrap(shelf("anniversaire").first { $0.filter == .suggested })
        XCTAssertEqual(Set(suggested.stickers.map(\.id)), ["gateau", "fete", "danse"])
        XCTAssertEqual(suggested.stickers.count, Set(suggested.stickers.map(\.id)).count)
    }

    func test_sections_sansTexteQuiAppelle_aucunFiltreSuggeres() {
        XCTAssertFalse(shelf("xqzw").contains { $0.filter == .suggested }, "un filtre vide est absent, jamais grisé")
        XCTAssertFalse(shelf("").contains { $0.filter == .suggested })
    }

    func test_sections_ordre_suggeresRecentsFavorisPuisIntentions() {
        let filters = shelf("anniversaire", recents: [.mee(catalog[4])], favorites: [.mee(catalog[0])]).map(\.filter)
        XCTAssertEqual(filters, [.suggested, .recents, .favorites, .intent(.bonjour), .intent(.amour), .intent(.fete)])
    }

    func test_sections_recentsEtFavoris_seulementLesMee_duCatalogue() throws {
        let sections = shelf("", recents: [.emoji("🔥"), StickerUsageEntry(kind: .mee, value: "disparu"), .mee(catalog[4])])
        let recents = try XCTUnwrap(sections.first { $0.filter == .recents })
        XCTAssertEqual(recents.stickers.map(\.id), ["rose"])
        XCTAssertFalse(sections.contains { $0.filter == .favorites })
    }

    func test_filters_finissentParTous_quiGardeLaFeuilleComplete() {
        XCTAssertEqual(ComposerStickerShelf.filters(shelf("anniversaire")).last, .all,
                       "packs, gabarits, recherche et boutique restent joignables dans le panneau")
    }

    // MARK: - Le filtre actif à l'ouverture

    func test_opening_stickerTireDuTexte_ouvreSurSuggeres() {
        let reading = ComposerTextReading(text: "anniversaire")
        let pick = ComposerStickerSuggestion.pick(reading: reading, recents: [], catalog: catalog)
        XCTAssertEqual(ComposerStickerShelf.opening(for: pick, sections: shelf("anniversaire")), .suggested)
    }

    func test_opening_stickerRecent_ouvreSurRecents() {
        let recents: [StickerUsageEntry] = [.mee(catalog[4])]
        let pick = ComposerStickerSuggestion.pick(reading: ComposerTextReading(text: ""), recents: recents, catalog: catalog)
        XCTAssertEqual(ComposerStickerShelf.opening(for: pick, sections: shelf("", recents: recents)), .recents)
    }

    func test_opening_sansRien_premiereIntention() {
        XCTAssertEqual(ComposerStickerShelf.opening(for: nil, sections: shelf("")), .intent(.bonjour))
    }

    func test_filterKey_allerRetour() {
        let all: [ComposerStickerShelf.Filter] = [.suggested, .recents, .favorites, .intent(.coupDeMou), .all]
        XCTAssertEqual(all.map { ComposerStickerShelf.Filter(key: $0.key) }, all)
    }

    /// Le vrai catalogue : « anniversaire » ouvre une section pleine (écran 11, quatre colonnes au moins une rangée).
    func test_sections_catalogueReel_anniversaire_auMoinsUneRangee() throws {
        let sections = ComposerStickerShelf.sections(reading: ComposerTextReading(text: "Bon anniv Awa"), recents: [],
                                                     favorites: [], catalog: MeeStickerCatalog.all,
                                                     intentOrder: MeeStickerCatalog.intentOrder)
        let suggested = try XCTUnwrap(sections.first)
        XCTAssertEqual(suggested.filter, .suggested)
        XCTAssertEqual(suggested.stickers.first?.emoji, "🎂")
        XCTAssertGreaterThanOrEqual(suggested.stickers.count, ComposerStickerShelf.columns)
        XCTAssertLessThanOrEqual(suggested.stickers.count, ComposerStickerShelf.suggestedLimit)
    }
}

/// **Loi 11, la place du sticker** : au repos il remplace l'envoi, pendant la
/// saisie il est juste avant lui ; pendant une prise, la plaque prend tout.
final class ComposerTrailingSlotTests: XCTestCase {

    func test_items_auReposAvecSticker_leStickerSeul() {
        XCTAssertEqual(ComposerTrailingSlot.items(hasContent: false, isRecording: false, hasSticker: true), [.sticker])
    }

    func test_items_enSaisieAvecSticker_stickerPuisEnvoi() {
        XCTAssertEqual(ComposerTrailingSlot.items(hasContent: true, isRecording: false, hasSticker: true), [.sticker, .send])
    }

    func test_items_sansSticker_lEnvoiSeul() {
        XCTAssertEqual(ComposerTrailingSlot.items(hasContent: false, isRecording: false, hasSticker: false), [.send])
        XCTAssertEqual(ComposerTrailingSlot.items(hasContent: true, isRecording: false, hasSticker: false), [.send])
    }

    func test_items_pendantUnePrise_lEnvoiSeul() {
        XCTAssertEqual(ComposerTrailingSlot.items(hasContent: false, isRecording: true, hasSticker: true), [.send])
    }

    // MARK: - Câblage

    private static let layoutPath = "Meeshy/Features/Main/Components/UniversalComposerBar+Layout.swift"
    private static let attachmentsPath = "Meeshy/Features/Main/Components/UniversalComposerBar+Attachments.swift"

    func test_laRangee_poseSesBoutonsParLaRegle() throws {
        let layout = AppSourceGuard.stripComments(try AppSourceGuard.unit(Self.layoutPath))
        XCTAssertTrue(layout.contains("ComposerTrailingSlot.items("), "la rangée lit la place du sticker dans la règle testée")
        XCTAssertEqual(layout.components(separatedBy: "stickerSuggestion").count - 1, 1,
                       "la suggestion se lit UNE fois par passe de la rangée")
    }

    /// Le panneau reçoit l'onglet par son API : une nouvelle identité le
    /// reconstruirait (sélection, défilement et détente perdus).
    func test_lePanneau_recoitLOngletParSaSelection_jamaisParUneIdentite() throws {
        let attachments = AppSourceGuard.stripComments(try AppSourceGuard.unit(Self.attachmentsPath))
        XCTAssertFalse(attachments.contains(".id(drawerInitialTab)"))
        XCTAssertFalse(attachments.contains(".id(drawerTab)"))
        XCTAssertTrue(attachments.contains("selection: $drawerSelection.tab"))
    }
}
