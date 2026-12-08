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

/// **Loi 11, la place du sticker** : le sticker est seul à droite du champ
/// tant que le clavier est là — la touche Retour envoie (retour porteur 10,
/// 2026-12-07). Clavier absent et quelque chose à envoyer : le bouton d'envoi
/// prend sa place (#23001). Pendant une prise, la plaque prend tout.
final class ComposerTrailingSlotTests: XCTestCase {

    func test_items_atRestWithSticker_stickerOnly() {
        XCTAssertEqual(ComposerTrailingSlot.items(isRecording: false, hasSticker: true), [.sticker])
    }

    func test_items_noSticker_nothing() {
        XCTAssertEqual(ComposerTrailingSlot.items(isRecording: false, hasSticker: false), [])
    }

    func test_items_whileRecording_nothing() {
        XCTAssertEqual(ComposerTrailingSlot.items(isRecording: true, hasSticker: true), [])
    }

    /// Une édition a une action VISIBLE : la coche prend la place du sticker.
    func test_items_editing_saveCheckReplacesTheSticker() {
        XCTAssertEqual(ComposerTrailingSlot.items(isRecording: false, hasSticker: true, isEditing: true), [.saveEdit])
        XCTAssertEqual(ComposerTrailingSlot.items(isRecording: true, hasSticker: true, isEditing: true), [])
    }

    /// Le clavier n'est pas là (panneau du (+) ouvert, ou clavier rangé) : la
    /// touche Retour non plus. Dès qu'il y a quelque chose à envoyer, le bouton
    /// d'envoi prend la place du sticker, à droite du champ (porteur, #23001).
    func test_items_keyboardHiddenWithContent_sendReplacesTheSticker() {
        XCTAssertEqual(ComposerTrailingSlot.items(isRecording: false, hasSticker: true, keyboardShown: false, hasContent: true), [.send])
        XCTAssertEqual(ComposerTrailingSlot.items(isRecording: false, hasSticker: false, keyboardShown: false, hasContent: true), [.send])
    }

    /// Clavier affiché : Retour envoie, la place reste au sticker (décision 16).
    func test_items_keyboardShownWithContent_stickerStays() {
        XCTAssertEqual(ComposerTrailingSlot.items(isRecording: false, hasSticker: true, keyboardShown: true, hasContent: true), [.sticker])
    }

    /// Rien à envoyer : un bouton qui ne ferait rien ne se pose pas (loi 4).
    func test_items_keyboardHiddenNothingToSend_stickerStays() {
        XCTAssertEqual(ComposerTrailingSlot.items(isRecording: false, hasSticker: true, keyboardShown: false, hasContent: false), [.sticker])
    }

    /// Le Sondage porte son propre envoi : deux « Envoyer » à l'écran feraient
    /// deux choses.
    func test_items_pageSendsItself_noRowSend() {
        XCTAssertEqual(ComposerTrailingSlot.items(isRecording: false, hasSticker: true, keyboardShown: false, hasContent: true,
                                                  pageSendsItself: true), [.sticker])
    }

    /// L'édition garde sa coche, la prise garde sa plaque.
    func test_items_keyboardHidden_editingOrRecording_keepTheirAction() {
        XCTAssertEqual(ComposerTrailingSlot.items(isRecording: false, hasSticker: true, isEditing: true, keyboardShown: false, hasContent: true),
                       [.saveEdit])
        XCTAssertEqual(ComposerTrailingSlot.items(isRecording: true, hasSticker: true, keyboardShown: false, hasContent: true), [])
    }

    /// Retour porteur 13 : le sticker est POSÉ sur la barre — ni case, ni
    /// fond, ni bordure.
    func test_suggestedSticker_isFrameless() throws {
        let button = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Main/Components/ComposerSuggestedStickerButton.swift"))
        XCTAssertFalse(button.contains("ComposerStickerCell("), "plus de case crème autour du sticker")
        XCTAssertFalse(button.contains(".background("), "aucun fond derrière le sticker")
        XCTAssertFalse(button.contains("strokeBorder"), "aucune bordure autour du sticker")
    }

    // MARK: - Le recalcul du sticker (retour porteur 13, relecture du lot #22700)

    func test_delay_emptyField_recomputesAtOnce() {
        XCTAssertNil(ComposerStickerSuggestion.delay(for: ""))
    }

    func test_delay_whileTyping_waitsForThePause() {
        XCTAssertEqual(ComposerStickerSuggestion.delay(for: "joyeux anniv"), ComposerStickerSuggestion.debounce)
        XCTAssertGreaterThanOrEqual(ComposerStickerSuggestion.debounce, .milliseconds(150))
        XCTAssertLessThanOrEqual(ComposerStickerSuggestion.debounce, .milliseconds(500))
    }

    /// La conversation passe en E2EE, le texte ne change pas : la clé change,
    /// donc le sticker se recalcule.
    func test_key_offerChangesWithSameText_isADifferentKey() {
        let before = ComposerStickerSuggestion.Key(text: "bon anniversaire", editing: false, offered: true)
        let after = ComposerStickerSuggestion.Key(text: "bon anniversaire", editing: false, offered: false)
        XCTAssertNotEqual(before, after)
    }

    func test_key_newRecentSticker_isADifferentKey() {
        let before = ComposerStickerSuggestion.Key(text: "", editing: false, recentHead: nil)
        let after = ComposerStickerSuggestion.Key(text: "", editing: false, recentHead: StickerUsageEntry(kind: .mee, value: "rose"))
        XCTAssertNotEqual(before, after)
    }

    /// Même avant le recalcul, un sticker dont l'onglet n'est plus servi ne se
    /// montre pas : son toucher ouvrirait un panneau sans Stickers.
    func test_shown_stickerTabNoLongerServed_hidesTheStaleSticker() {
        let pick = ComposerStickerSuggestion.Pick(
            sticker: MeeSticker(id: "gateau", tab: .mee, intent: .fete, title: "gateau", emoji: "🎂", animated: false),
            origin: .text(word: "anniversaire"))
        XCTAssertEqual(ComposerStickerSuggestion.shown(pick: pick, offered: true), pick)
        XCTAssertNil(ComposerStickerSuggestion.shown(pick: pick, offered: false))
    }

    // MARK: - Câblage

    private static let layoutPath = "Meeshy/Features/Main/Components/UniversalComposerBar+Layout.swift"
    private static let attachmentsPath = "Meeshy/Features/Main/Components/UniversalComposerBar+Attachments.swift"

    func test_laRangee_poseSesBoutonsParLaRegle() throws {
        let layout = AppSourceGuard.stripComments(try AppSourceGuard.unit(Self.layoutPath))
        XCTAssertTrue(layout.contains("ComposerTrailingSlot.items("), "la rangée lit la place du sticker dans la règle testée")
        XCTAssertTrue(layout.contains("keyboardShown: isFocused"), "le clavier se lit au focus du champ")
        XCTAssertTrue(layout.contains("ComposerRowSendButton("), "la rangée pose le bouton d'envoi quand la règle le demande")
        XCTAssertTrue(layout.contains(".task(id: stickerKey)"), "la clé du recalcul porte l'offre et les récents")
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
