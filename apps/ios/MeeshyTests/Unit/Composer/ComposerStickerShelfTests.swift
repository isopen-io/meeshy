import XCTest
import MeeshySDK
import MeeshyUI
@testable import Meeshy

/// **Écran 11 de la planche de la barre, vue à plat** (#23116, #23097) :
/// l'onglet Stickers du panneau porte EN HAUT « Suggérés · Favoris · Récents ·
/// Normal · Instant · Duo », « Suggérés » actif quand le texte appelle un
/// sticker, une section « Suggérés pour « mot » », et le sticker de la barre
/// mis en valeur. Plus de puce « Tous » ni de feuille derrière elle.
@MainActor
final class ComposerStickerShelfTests: XCTestCase {

    private func sticker(_ id: String, _ emoji: String, _ intent: MeeSticker.Intent) -> MeeSticker {
        MeeSticker(id: id, tab: .mee, intent: intent, title: id, emoji: emoji, animated: false)
    }

    private var catalog: [MeeSticker] {
        [sticker("coucou", "👋", .bonjour), sticker("gateau", "🎂", .fete), sticker("fete", "🥳", .fete),
         sticker("danse", "💃", .fete), sticker("rose", "🌹", .amour), sticker("bisou", "😘", .amour)]
    }

    private func suggested(_ text: String) -> ComposerStickerShelf.Suggested? {
        ComposerStickerShelf.suggested(reading: ComposerTextReading(text: text), catalog: catalog)
    }

    func test_suggested_texteAnniversaire_leMotEtLeGateauDAbord() throws {
        let served = try XCTUnwrap(suggested("Bon anniversaire Awa !"))
        XCTAssertEqual(served.word, "anniversaire")
        XCTAssertEqual(served.stickers.first?.id, "gateau")
        XCTAssertTrue(served.stickers.map(\.id).contains("fete"))
    }

    /// La section se complète des voisins d'intention : la grille n'est pas une case seule.
    func test_suggested_completesParLIntentionDuSticker_sansDoublon() throws {
        let served = try XCTUnwrap(suggested("anniversaire"))
        XCTAssertEqual(Set(served.stickers.map(\.id)), ["gateau", "fete", "danse"])
        XCTAssertEqual(served.stickers.count, Set(served.stickers.map(\.id)).count)
    }

    func test_suggested_sansTexteQuiAppelle_aucunePuceSuggeres() {
        XCTAssertNil(suggested("xqzw"))
        XCTAssertNil(suggested(""))
        XCTAssertFalse(ComposerStickerShelf.chips(suggested: nil, recents: [], favorites: []).contains(.suggested),
                       "une puce vide est absente, jamais grisée")
    }

    func test_chips_ordre_suggeresFavorisRecentsPuisLesTroisTypes_sansTous() throws {
        let chips = ComposerStickerShelf.chips(suggested: try XCTUnwrap(suggested("anniversaire")),
                                               recents: [.mee(catalog[4])], favorites: [.mee(catalog[0])])
        XCTAssertEqual(chips, [.suggested, .favorites, .recents, .normal, .instant, .duo])
    }

    // MARK: - La puce active à l'ouverture

    func test_opening_stickerTireDuTexte_ouvreSurSuggeres_leStickerMisEnValeur() throws {
        let reading = ComposerTextReading(text: "anniversaire")
        let pick = ComposerStickerSuggestion.pick(reading: reading, recents: [], catalog: MeeStickerCatalog.all)
        XCTAssertEqual(pick?.fromText, true)
        let state = ComposerStickerDrawerState(reading: reading, pick: pick, chosen: nil) { _ in }
        XCTAssertEqual(state.chip, .suggested)
        let host = state.host(accent: .red)
        XCTAssertEqual(host.chip, .suggested)
        XCTAssertEqual(host.highlighted, try XCTUnwrap(pick.map { StickerShelfItem.mee($0.sticker).id }))
        XCTAssertTrue(host.suggested.map(\.id).contains(try XCTUnwrap(host.highlighted)),
                      "le sticker de la barre est dans la section qui s'ouvre (#23097)")
    }

    func test_opening_stickerRecent_ouvreSurRecents() {
        let recents: [StickerUsageEntry] = [.mee(catalog[4])]
        let pick = ComposerStickerSuggestion.pick(reading: ComposerTextReading(text: ""), recents: recents, catalog: catalog)
        let chips = ComposerStickerShelf.chips(suggested: nil, recents: recents, favorites: [])
        XCTAssertEqual(ComposerStickerShelf.opening(for: pick, chips: chips), .recents)
    }

    func test_opening_sansRien_premierType() {
        let chips = ComposerStickerShelf.chips(suggested: nil, recents: [], favorites: [])
        XCTAssertEqual(ComposerStickerShelf.opening(for: nil, chips: chips), .normal)
    }

    /// La puce touchée en haut du panneau revient à l'état par sa clé.
    func test_filters_laPuceTouchee_revientParSaCle() throws {
        var chosen: StickerFlatChip?
        let state = ComposerStickerDrawerState(reading: ComposerTextReading(text: ""), pick: nil, chosen: nil) { chosen = $0 }
        XCTAssertEqual(state.filters.chips.map(\.id), state.chips.map(\.rawValue))
        state.choose(StickerFlatChip(rawValue: StickerFlatChip.instant.rawValue))
        XCTAssertEqual(chosen, .instant)
    }

    /// Le vrai catalogue : « anniversaire » ouvre une section pleine (écran 11, au moins une rangée).
    func test_suggested_catalogueReel_anniversaire_auMoinsUneRangee() throws {
        let served = try XCTUnwrap(ComposerStickerShelf.suggested(reading: ComposerTextReading(text: "Bon anniv Awa"),
                                                                  catalog: MeeStickerCatalog.all))
        XCTAssertEqual(served.stickers.first?.emoji, "🎂")
        XCTAssertGreaterThanOrEqual(served.stickers.count, 4)
        XCTAssertLessThanOrEqual(served.stickers.count, ComposerStickerShelf.suggestedLimit)
    }
}

/// **Loi 11, la place du sticker** : le sticker est seul à droite du champ —
/// le bouton d'envoi a quitté la barre (retour porteur 10, 2026-12-07), la
/// touche Retour envoie. Pendant une prise, la plaque prend tout.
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

    // MARK: - Retour porteur 26 (2026-12-08) : sans clavier, Retour n'existe pas

    /// Du contenu à envoyer et le clavier caché : le bouton Envoyer prend la
    /// place du sticker — sans clavier, aucune touche Retour n'envoie.
    func test_items_contentAndKeyboardHidden_sendReplacesTheSticker() {
        XCTAssertEqual(ComposerTrailingSlot.items(isRecording: false, hasSticker: true, canSend: true, keyboardShown: false), [.send])
        XCTAssertEqual(ComposerTrailingSlot.items(isRecording: false, hasSticker: false, canSend: true, keyboardShown: false), [.send])
    }

    /// Clavier affiché : le sticker contextuel reste, Retour envoie (retour 10).
    func test_items_contentAndKeyboardShown_stickerStays() {
        XCTAssertEqual(ComposerTrailingSlot.items(isRecording: false, hasSticker: true, canSend: true, keyboardShown: true), [.sticker])
    }

    func test_items_nothingToSendKeyboardHidden_stickerStays() {
        XCTAssertEqual(ComposerTrailingSlot.items(isRecording: false, hasSticker: true, canSend: false, keyboardShown: false), [.sticker])
    }

    func test_items_editingKeyboardHidden_saveCheckNotSend() {
        XCTAssertEqual(ComposerTrailingSlot.items(isRecording: false, hasSticker: true, isEditing: true, canSend: true, keyboardShown: false), [.saveEdit])
    }

    func test_items_recordingKeyboardHidden_nothing() {
        XCTAssertEqual(ComposerTrailingSlot.items(isRecording: true, hasSticker: true, canSend: true, keyboardShown: false), [])
    }

    func test_barSends_keyboardHiddenWithContent_theBarCarriesTheSend() {
        XCTAssertTrue(ComposerTrailingSlot.barSends(items: [.send], fieldFocused: false))
        XCTAssertTrue(ComposerTrailingSlot.barSends(items: [.saveEdit], fieldFocused: false))
    }

    func test_barSends_onlyASticker_andNoFocus_theBarDoesNotSend() {
        XCTAssertFalse(ComposerTrailingSlot.barSends(items: [.sticker], fieldFocused: false))
        XCTAssertFalse(ComposerTrailingSlot.barSends(items: [], fieldFocused: false))
    }

    func test_barSends_fieldFocused_theKeyboardCarriesTheSend_evenBesideASticker() {
        XCTAssertTrue(ComposerTrailingSlot.barSends(items: [.sticker], fieldFocused: true),
                      "le panneau qui attend le clavier ne fait pas reparaître « Envoyer » le temps de la montée")
    }

    func test_laRangee_poseLeBoutonEnvoyerDeLaRegle() throws {
        let layout = AppSourceGuard.stripComments(try AppSourceGuard.unit(Self.layoutPath))
        XCTAssertTrue(layout.contains("ComposerTrailingActions("), "le bouton Envoyer suit la règle testée")
        XCTAssertTrue(layout.contains("items: trailingItems"), "la rangée pose les éléments de la règle")
        let send = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Main/Components/UniversalComposerBar+Send.swift"))
        XCTAssertTrue(send.contains("keyboardShown: isFocused"), "le clavier affiché se lit sur le focus du champ")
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
        let send = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Main/Components/UniversalComposerBar+Send.swift"))
        XCTAssertTrue(layout.contains("items: trailingItems") && send.contains("ComposerTrailingSlot.items("),
                      "la rangée lit la place du sticker dans la règle testée")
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
