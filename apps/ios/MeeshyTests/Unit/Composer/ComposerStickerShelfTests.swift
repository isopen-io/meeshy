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
        XCTAssertEqual(chips, [.suggested, .favorites, .recents, .normal, .duo], "Instant a quitté les puces (#23220)")
    }

    // MARK: - Les Instants ont quitté le panneau pour la feuille de l'appui long (#24574)

    func test_drawerState_uneChoixInstantRetombeSurLesPucesDuPanneau_sansOngletDInstant() {
        for chosen in [StickerFlatChip.instant, .vivant] {
            let state = ComposerStickerDrawerState(reading: ComposerTextReading(text: ""), pick: nil, chosen: chosen) { _ in }
            XCTAssertTrue(state.chips.contains(state.chip), "le panneau ne sert plus la vue des Instants")
            XCTAssertNil(state.host(accent: .red).instantTab)
            XCTAssertEqual(state.filters.chips.map(\.id), state.chips.map(\.rawValue))
        }
    }

    func test_drawerState_rangeeDesStickers_sansOnglet() {
        let state = ComposerStickerDrawerState(reading: ComposerTextReading(text: ""), pick: nil, chosen: nil) { _ in }
        XCTAssertNil(state.host(accent: .red).instantTab)
        XCTAssertEqual(state.filters.chips.map(\.id), state.chips.map(\.rawValue))
    }

    // MARK: - La feuille de l'appui long sur le sticker : les stickers vivants (#24574)

    func test_liveStickers_servirLesOngletsParDonnee_laPuceVivantEnTete() {
        var tab: StickerInstantTab?
        let live = ComposerLiveStickers(catalogue: nil, vivant: false, tab: nil, onTab: { tab = $0 }, onMore: {})
        XCTAssertEqual(live.chip, .instant)
        XCTAssertEqual(live.instantTabs.first, .heure)
        XCTAssertTrue(Set(live.instantTabs).isSuperset(of: [.heure, .lieu, .meteo, .texte]),
                      "les Instants de Mee et les familles vivantes sont servis")
        XCTAssertTrue(Set(live.instantTabs).isSuperset(of: [.date, .distance, .niveau]),
                      "les vivants remplissent la date, la distance et le niveau (#23669)")
        XCTAssertEqual(live.instantTab, live.instantTabs.first, "le premier onglet servi s'ouvre")
        XCTAssertEqual(live.filters.chips.map(\.id),
                       [ComposerLiveStickers.moreID, StickerFlatChip.vivant.rawValue] + live.instantTabs.map(\.rawValue),
                       "« Plus » ouvre la rangée, devant la puce Vivant et les onglets (#23669, #24651)")
        XCTAssertEqual(live.filters.mode, .multiple)
        live.filters.onChange([], StickerInstantTab.meteo.rawValue)
        XCTAssertEqual(tab, .meteo)
    }

    /// Retour porteur du 2026-12-18 (#24651) : « Tous les stickers » devient l'onglet « Plus », en tête de la rangée.
    /// Le toucher ouvre tous les stickers ; « Plus » n'est jamais sélectionné et ne choisit ni onglet ni Vivant.
    func test_liveStickers_lOngletPlus_ouvreTousLesStickers_enTeteDeLaRangee() {
        var more = 0
        var vivant: [Bool] = []
        var tab: StickerInstantTab?
        let live = ComposerLiveStickers(catalogue: nil, vivant: false, tab: nil, onVivant: { vivant.append($0) },
                                        onTab: { tab = $0 }, onMore: { more += 1 })
        XCTAssertEqual(live.filters.chips.first?.id, ComposerLiveStickers.moreID)
        XCTAssertEqual(live.filters.chips.first?.title, String(localized: "composer.liveStickers.more", defaultValue: "Plus", bundle: .main))
        XCTAssertFalse(live.filters.selection.contains(ComposerLiveStickers.moreID))
        live.filters.onChange([], ComposerLiveStickers.moreID)
        XCTAssertEqual(more, 1)
        XCTAssertEqual(vivant, [])
        XCTAssertNil(tab)
        XCTAssertFalse(StickerInstantTab.allCases.map(\.rawValue).contains(ComposerLiveStickers.moreID))
        XCTAssertNotEqual(ComposerLiveStickers.moreID, StickerFlatChip.vivant.rawValue)
        XCTAssertFalse(ComposerLiveStickers(catalogue: nil, vivant: false, tab: nil).filters.chips.map(\.id).contains(ComposerLiveStickers.moreID),
                       "sans suite offerte, pas d'onglet « Plus » (loi 4)")
    }

    func test_liveStickers_laVueDuSDKRecoitLaPuceLOngletEtLeMessage() {
        let live = ComposerLiveStickers(catalogue: nil, vivant: false, tab: .meteo)
        let host = live.host(draft: "On se voit à 18 h", accent: .red)
        XCTAssertEqual(host.chip, .instant, "la feuille tient la rangée : la vue n'en dessine aucune")
        XCTAssertEqual(host.instantTab, .meteo)
        XCTAssertEqual(host.draft, "On se voit à 18 h", "le champ Message des Instants suit le brouillon (#23188)")
    }

    func test_liveStickers_figes_laPuceVivantLesFaitVivre() {
        var vivant: [Bool] = []
        let live = ComposerLiveStickers(catalogue: nil, vivant: false, tab: nil, onVivant: { vivant.append($0) })
        XCTAssertTrue(live.offersVivant)
        XCTAssertFalse(live.filters.selection.contains(StickerFlatChip.vivant.rawValue))
        live.filters.onChange([], StickerFlatChip.vivant.rawValue)
        XCTAssertEqual(vivant, [true])
    }

    func test_liveStickers_vivant_lesMemesOngletsEnDirect_etLaPuceLesRefige() throws {
        var vivant: [Bool] = []
        var tab: StickerInstantTab?
        let live = ComposerLiveStickers(catalogue: nil, vivant: true, tab: nil,
                                        onVivant: { vivant.append($0) }, onTab: { tab = $0 })
        XCTAssertEqual(live.chip, .vivant)
        XCTAssertEqual(live.host(draft: "", accent: .red).chip, .vivant)
        XCTAssertTrue(live.instantTabs.contains(.heure), "l'heure est la donnée qui vit")
        XCTAssertTrue(live.instantTabs.contains(.niveau), "la pile part en direct par la batterie (#23815)")
        XCTAssertTrue(live.instantTabs.contains(.distance), "la route part en direct par la distance (#23813)")
        let shown = try XCTUnwrap(live.instantTab)
        XCTAssertEqual(live.filters.selection, [StickerFlatChip.vivant.rawValue, shown.rawValue])
        live.filters.onChange([], StickerFlatChip.vivant.rawValue)
        XCTAssertEqual(vivant, [false])
        XCTAssertNil(tab, "la puce Vivant ne choisit pas d'onglet")
    }

    func test_liveStickerSheet_lesCadresAMots_seulementAvecDesMotsEtUnHoteQuiLesEnvoie() {
        XCTAssertEqual(ComposerLiveStickerRequest.frameWords(text: "  Bravo  ", offersFrames: true), "Bravo")
        XCTAssertNil(ComposerLiveStickerRequest.frameWords(text: "   ", offersFrames: true), "sans mots, aucun cadre")
        XCTAssertNil(ComposerLiveStickerRequest.frameWords(text: "Bravo", offersFrames: false),
                     "un hôte qui ne sait pas envoyer un cadre n'en montre pas (loi 4)")
    }

    func test_liveStickerSheet_seMonteAvecLesFeuillesDeLaBarre_etMeneATousLesStickers() throws {
        let sheets = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Main/Components/ComposerBarSheets.swift"))
        XCTAssertTrue(sheets.contains("ComposerLiveStickerSheet("), "la feuille est montée avec les autres feuilles de la barre")
        let sheet = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Main/Components/ComposerLiveStickerSheet.swift"))
        XCTAssertTrue(sheet.contains(".presentationDetents([.medium, .large])"))
        XCTAssertTrue(sheet.contains(".presentationDragIndicator(.visible)"))
        XCTAssertTrue(sheet.contains("ComposerDrawerStickerPage("), "la même vue du SDK que le panneau, pas une seconde")
        XCTAssertTrue(sheet.contains("ComposerTextStickerFrames("), "les cadres à mots restent atteignables")
        XCTAssertTrue(sheet.contains("onMore: { onAllStickers(); dismiss() }"), "l'onglet « Plus » mène à tous les stickers (#24651)")
        XCTAssertFalse(sheet.contains("\"common.cancel\""), "plus de bouton Annuler (#24651)")
        XCTAssertFalse(sheet.contains("\"composer.liveStickers.all\""), "plus de raccourci « Tous les stickers » dans la barre de navigation")
        XCTAssertTrue(sheet.contains("Image(systemName: \"xmark\")"), "au plus un ✕")
        XCTAssertTrue(sheet.contains("\"common.close\""), "le ✕ se nomme « Fermer »")
        XCTAssertTrue(sheets.contains("onDismiss: { afterDismiss?()"),
                      "le panneau ne s'ouvre qu'une fois la feuille partie : le champ qui reprend le focus ne le replie pas")
        let attachments = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Main/Components/UniversalComposerBar+Attachments.swift"))
        XCTAssertTrue(attachments.contains("onAllStickers: { openStickerDrawer() }"),
                      "« Tous les stickers » ouvre le panneau d'ajout sur Stickers")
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

    /// Le sticker posé à droite, même tiré des récents, ouvre une section qui le montre EN PREMIER, puis ses
    /// semblables — jamais une section qui ne le contient pas (#23097).
    func test_suggested_stickerDeLaBarreSansTexte_enTete_puisSesVoisinsDIntention() throws {
        let pick = ComposerStickerSuggestion.Pick(sticker: catalog[4], origin: .recent)
        let served = try XCTUnwrap(ComposerStickerShelf.suggested(reading: ComposerTextReading(text: ""),
                                                                  catalog: catalog, pick: pick))
        XCTAssertEqual(served.stickers.map(\.id), ["rose", "bisou"])
        XCTAssertFalse(served.fromText)
    }

    func test_suggested_stickerDeLaBarreTireDuTexte_resteEnTete_devantCeQueLeTexteAppelle() throws {
        let reading = ComposerTextReading(text: "anniversaire")
        let pick = ComposerStickerSuggestion.Pick(sticker: catalog[2], origin: .text(word: "anniversaire"))
        let served = try XCTUnwrap(ComposerStickerShelf.suggested(reading: reading, catalog: catalog, pick: pick))
        XCTAssertEqual(served.stickers.first?.id, "fete")
        XCTAssertEqual(Set(served.stickers.map(\.id)), ["gateau", "fete", "danse"])
        XCTAssertEqual(served.word, "anniversaire")
    }

    func test_drawerState_stickerRecentDeLaBarre_misEnValeurEtEnTeteDeSuggeres() throws {
        let pick = ComposerStickerSuggestion.Pick(sticker: catalog[4], origin: .recent)
        let state = ComposerStickerDrawerState(reading: ComposerTextReading(text: ""), pick: pick,
                                               chosen: ComposerDrawerSelection.stickers(keeping: ComposerDrawerSelection()).stickerFilter) { _ in }
        let host = state.host(accent: .red)
        XCTAssertEqual(state.chip, .suggested, "toucher le sticker de la barre ouvre Suggérés")
        XCTAssertEqual(host.highlighted, StickerShelfItem.mee(catalog[4]).id)
        XCTAssertEqual(host.suggested.first?.id, host.highlighted)
    }

    func test_drawerSelection_stickerDeLaBarre_ouvreSurSuggeres() {
        XCTAssertEqual(ComposerDrawerSelection.stickers(keeping: ComposerDrawerSelection()).stickerFilter, .suggested)
        XCTAssertNil(ComposerDrawerSelection().stickerFilter, "le (+) garde sa puce d'ouverture")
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
        state.choose(StickerFlatChip(rawValue: StickerFlatChip.duo.rawValue))
        XCTAssertEqual(chosen, .duo)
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

/// **Loi 11, la place du sticker** : à droite du champ, le sticker quand le
/// champ est vide, l'ancien bouton Envoyer dès qu'il y a du contenu (#23151) ;
/// la touche Retour envoie aussi. Pendant une prise, la plaque prend tout.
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

    // MARK: - #23151 : Envoyer paraît dès qu'il y a du contenu, quel que soit le clavier

    /// iOS ne dit pas qu'on est passé au panneau emoji (le mode d'entrée reste
    /// « en-US ») : seul le CONTENU décide, comme l'ancien bouton.
    func test_items_content_sendReplacesTheSticker_whateverTheKeyboard() {
        XCTAssertEqual(ComposerTrailingSlot.items(isRecording: false, hasSticker: true, canSend: true), [.send])
        XCTAssertEqual(ComposerTrailingSlot.items(isRecording: false, hasSticker: false, canSend: true), [.send])
    }

    func test_items_nothingToSend_stickerStays() {
        XCTAssertEqual(ComposerTrailingSlot.items(isRecording: false, hasSticker: true, canSend: false), [.sticker])
    }

    func test_items_editingWithContent_saveCheckNotSend() {
        XCTAssertEqual(ComposerTrailingSlot.items(isRecording: false, hasSticker: true, isEditing: true, canSend: true), [.saveEdit])
    }

    /// #24360, I6 — pendant une prise, Envoyer paraît dès qu'un texte ou une image accompagne l'audio.
    func test_items_recordingWithTextOrImage_send() {
        XCTAssertEqual(ComposerTrailingSlot.items(isRecording: true, hasSticker: true, canSend: true), [.send])
        XCTAssertEqual(ComposerTrailingSlot.items(isRecording: true, hasSticker: true, isEditing: true, canSend: true), [.send])
    }

    /// L'ancien bouton (#23151) : le disque à l'accent, l'avion en papier. Son appui long est réservé à la
    /// programmation des messages (#24574) : il n'ouvre plus rien.
    func test_sendButton_isTheFormerButton_itsLongPressOpensNothing() throws {
        let button = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Main/Components/ComposerSendButton.swift"))
        XCTAssertTrue(button.contains("paperplane.fill"), "l'avion en papier de l'ancien bouton")
        XCTAssertTrue(button.contains("LinearGradient("), "le disque dégradé à l'accent de la conversation")
        XCTAssertFalse(button.contains("LongPressGesture("), "l'appui long d'Envoyer n'ouvre rien (#24574)")
        XCTAssertFalse(button.contains("onTextStickers"), "les cadres à mots ont quitté Envoyer pour le sticker")
        XCTAssertTrue(button.contains("ComposerSendScaleActions("), "les paliers de taille restent au lecteur d'écran")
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
        XCTAssertTrue(send.contains("|| hasContent)"), "le contenu décide d'Envoyer")
        XCTAssertTrue(send.contains("canSend: ComposerVoiceBandLaw.sendsWhileRecording(recording: effectiveIsRecording)"),
                      "pendant la prise, la loi de la bande décide (I6, #24927)")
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
