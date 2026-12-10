import XCTest
import MeeshyUI
@testable import Meeshy

/// **Le panneau du (+) reste ouvert pendant qu'on choisit** (#22110, tranche de
/// #21962). Depuis que les tuiles sont devenues des onglets (#22444, loi 2),
/// chaque onglet-porte branche sa porte telle quelle, sans refermer le panneau.
final class ComposerDrawerAfterPickTests: XCTestCase {

    private func attachmentsCode() throws -> String {
        let url = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent("Meeshy/Features/Main/Components/UniversalComposerBar+Attachments.swift")
        return AppSourceGuard.stripComments(try String(contentsOf: url, encoding: .utf8))
    }

    private func occurrences(of needle: String, in code: String) -> Int {
        code.components(separatedBy: needle).count - 1
    }

    func test_everyDoorTab_opensItsDoorWithoutClosingThePanel() throws {
        let code = try attachmentsCode()
        XCTAssertTrue(code.contains("carouselDoor(for: tab)"), "L'onglet ouvre sa porte, le panneau reste là.")
        XCTAssertFalse(code.contains("ComposerDrawerAfterPick"), "Plus aucune tuile ne referme le tiroir.")
    }

    // MARK: - Ce qu'un onglet montre (#22694)

    /// Un hôte qui sert l'onglet en ligne le montre dans le panneau, avant toute porte.
    func test_route_tabServedInline_showsTheInlinePage() {
        for tab in [ComposerDrawerTab.gallery, .meeshy, .poll, .location, .contact, .kernel] {
            XCTAssertEqual(ComposerDrawerPageRoute.route(tab, servedInline: true), .inline, "\(tab)")
        }
    }

    /// Un hôte sans vues en ligne (commentaires, story, réponse à un média) garde chaque porte.
    func test_route_hostWithoutInlinePages_keepsEveryDoor() {
        for tab in [ComposerDrawerTab.gallery, .meeshy, .poll, .location, .contact, .kernel] {
            XCTAssertEqual(ComposerDrawerPageRoute.route(tab, servedInline: false), .door, "\(tab)")
        }
    }

    /// Récents en sections (#22446) : la Galerie porte la grille des médias,
    /// son propre contenu, avant toute vue en ligne ou porte.
    func test_route_galleryWhileItHoldsTheGrid_carriesItsOwnContent() {
        XCTAssertEqual(ComposerDrawerPageRoute.route(.gallery, servedInline: true, galleryIsGrid: true), .content)
        XCTAssertEqual(ComposerDrawerPageRoute.route(.gallery, servedInline: false, galleryIsGrid: true), .content)
        XCTAssertEqual(ComposerDrawerPageRoute.route(.meeshy, servedInline: false, galleryIsGrid: true), .door)
    }

    func test_route_recentsStickersEmoji_carryTheirOwnContent() {
        for tab in [ComposerDrawerTab.recents, .stickers, .emoji] {
            XCTAssertEqual(ComposerDrawerPageRoute.route(tab, servedInline: true), .content, "\(tab)")
            XCTAssertEqual(ComposerDrawerPageRoute.route(tab, servedInline: false), .content, "\(tab)")
        }
    }

    /// Écran P5 (#22112, #22785) : le panneau cède au clavier qu'ouvre un champ
    /// de ses pages (`composerPanelFieldFocus`), donc le sondage se compose et
    /// le lieu se cherche EN LIGNE — plus aucune feuille pour ces deux onglets.
    func test_conversation_servesContactMeeshyKernelPollAndLocationInline() {
        XCTAssertEqual(ComposerDrawerInlinePages.conversationTabs, [.contact, .meeshy, .kernel, .poll, .location])
    }

    /// Une vue en ligne se ferme vers le panneau, jamais vers l'écran qui le porte.
    @MainActor
    func test_inlineClose_withAPanelHost_closesThePanel_notTheScreen() {
        var panelClosed = false
        var screenDismissed = false
        MeeshySheetClose.perform(host: { panelClosed = true }, system: { screenDismissed = true })
        XCTAssertTrue(panelClosed)
        XCTAssertFalse(screenDismissed)
    }

    @MainActor
    func test_inlineClose_withoutAHost_dismissesTheSheet() {
        var screenDismissed = false
        MeeshySheetClose.perform(host: nil, system: { screenDismissed = true })
        XCTAssertTrue(screenDismissed)
    }

    /// **Une bande des récents, pas deux** (revue de #22444). La Galerie montait
    /// une seconde `RecentMediaStrip` sur le MÊME modèle : la page qui sortait
    /// suspendait la photothèque (`model.suspend()` à sa disparition) pendant
    /// que l'autre la montrait, et chaque bande tenait SA sélection — trois
    /// photos choisies dans Récents, puis la Galerie, et tout repartait de zéro
    /// (loi 4 : la sélection se cumule entre onglets). La bande n'est montée que
    /// par Récents ; la Galerie ouvre la photothèque par le point unique, la
    /// sélection des récents comprise, comme la tuile « + ». La
    /// Galerie a UN relais : la sélection ne se compose
    /// qu’à un endroit, et la photothèque garde ses deux appelants dans la
    /// barre (`ComposerPanelHandleLawTests`).
    func test_theRecentStrip_isMountedByRecentsOnly_andTheGalleryCarriesItsSelection() throws {
        let code = try attachmentsCode()
        XCTAssertEqual(occurrences(of: "RecentMediaStrip(", in: code), 1, "une seule bande construite")
        XCTAssertEqual(occurrences(of: "recentMediaPage", in: code), 2, "déclarée une fois, montée par Récents seul")
        XCTAssertEqual(occurrences(of: "openFullPhotoLibrary(preselecting: recentStripSelectionIds)", in: code), 1,
                       "un seul relais reprend la sélection des récents")
        XCTAssertEqual(occurrences(of: "{ openFullPhotoLibraryKeepingRecentSelection() }", in: code), 1,
                       "la Galerie passe par ce relais ; la poignée ne fait plus que porter le panneau (#22694)")
    }
}

/// **Le (+) porte le nombre de pièces jointes** (#22110). Le compte réunit les
/// pièces de la barre et celles que l'hôte tient (la conversation garde les
/// siennes) ; VoiceOver le lit, libellé tiré du catalogue.
@MainActor
final class ComposerPlusBadgeTests: XCTestCase {

    private func pieces(_ n: Int) -> [ComposerAttachment] {
        (0..<n).map { ComposerAttachment(id: "p\($0)", type: .image, name: "photo-\($0)") }
    }

    func test_count_noPiece_isZero() {
        XCTAssertEqual(ComposerPlusBadge.count(allAttachments: []), 0)
    }

    func test_count_barPieces_areCounted() {
        XCTAssertEqual(ComposerPlusBadge.count(allAttachments: pieces(3)), 3)
    }

    func test_count_hostPieces_addToBarPieces() {
        XCTAssertEqual(ComposerPlusBadge.count(allAttachments: pieces(1), hostPieces: 2), 3)
    }

    func test_count_negativeHostPieces_neverLowerTheCount() {
        XCTAssertEqual(ComposerPlusBadge.count(allAttachments: pieces(2), hostPieces: -5), 2)
    }

    /// Ouvert, le (+) devient le clavier (écrans 10 et 11 de la barre) : son nom dit qu'il rend le clavier.
    func test_buttonLabel_openPanel_saysItReturnsToTheKeyboard_andKeepsTheCount() {
        let back = String(localized: "composer.a11y.backToKeyboard", bundle: .main)
        XCTAssertNotEqual(back, "composer.a11y.backToKeyboard", "la clé existe au catalogue")
        XCTAssertEqual(ComposerPlusBadge.buttonLabel(drawerOpen: true, count: 0), back)
        XCTAssertTrue(ComposerPlusBadge.buttonLabel(drawerOpen: true, count: 2).hasPrefix(back + ", "))
    }

    /// Le glyphe dit ce que fait le toucher : fermé il ouvre (+), ouvert il rend le clavier (planche, jamais ×).
    func test_symbol_openPanel_isTheKeyboard() {
        XCTAssertEqual(ComposerPlusButton.symbol(isOpen: true), "keyboard")
    }

    func test_symbol_closedPanel_isThePlus() {
        XCTAssertEqual(ComposerPlusButton.symbol(isOpen: false), "plus")
    }

    func test_accessibilityLabel_noPiece_isTheActionAlone() {
        XCTAssertEqual(ComposerPlusBadge.accessibilityLabel(action: "Action", count: 0), "Action")
    }

    func test_accessibilityLabel_pieces_appendsTheCatalogueCount() {
        let catalogue = String.localizedStringWithFormat(
            String(localized: "composer.a11y.plusBadgeCount", bundle: .main), 3
        )
        XCTAssertNotEqual(catalogue, "composer.a11y.plusBadgeCount", "la clé existe au catalogue")
        XCTAssertEqual(ComposerPlusBadge.accessibilityLabel(action: "Action", count: 3), "Action, \(catalogue)")
    }
}

/// La rangée d'outils (éphémère, vue unique, effets, langue, caméra) s'efface quand le panneau
/// d'ajout est ouvert, comme pendant une prise (écrans 10 et 11 de la barre).
final class ComposerToolbarRowLawTests: XCTestCase {
    func test_shows_atRest_isTrue() {
        XCTAssertTrue(ComposerToolbarRowLaw.shows(recording: false, panelOpen: false))
    }

    func test_shows_panelOpen_isFalse() {
        XCTAssertFalse(ComposerToolbarRowLaw.shows(recording: false, panelOpen: true))
    }

    func test_shows_recording_isFalse() {
        XCTAssertFalse(ComposerToolbarRowLaw.shows(recording: true, panelOpen: false))
    }

    // MARK: - Ce qui survit à la rangée effacée (recette 2, revue)

    func test_survivors_atRest_isEmpty_theRowCarriesEverything() {
        XCTAssertEqual(ComposerToolbarRowLaw.survivors(recording: false, panelOpen: false, hasCounter: true,
                                                       offersFold: true, foldSurvivesRecording: true, foldSurvivesPanel: true), [])
    }

    /// Réponse à une story : son ⌄ « Masquer la zone de commentaire » reste là, panneau ouvert.
    func test_survivors_storyReply_panelOpen_keepsTheFold() {
        XCTAssertEqual(ComposerToolbarRowLaw.survivors(recording: false, panelOpen: true, hasCounter: false,
                                                       offersFold: true, foldSurvivesRecording: true, foldSurvivesPanel: true), [.fold])
    }

    /// Feuille de commentaires du fil : son ⌄ ne survit pas à une prise, mais survit au panneau.
    func test_survivors_feedComments_panelOpen_keepsTheFold() {
        XCTAssertEqual(ComposerToolbarRowLaw.survivors(recording: false, panelOpen: true, hasCounter: false,
                                                       offersFold: true, foldSurvivesRecording: false, foldSurvivesPanel: true), [.fold])
    }

    func test_survivors_feedComments_recording_leavesTheBarBare() {
        XCTAssertEqual(ComposerToolbarRowLaw.survivors(recording: true, panelOpen: false, hasCounter: true,
                                                       offersFold: true, foldSurvivesRecording: false, foldSurvivesPanel: true), [])
    }

    func test_survivors_storyReply_recording_keepsOnlyTheFold() {
        XCTAssertEqual(ComposerToolbarRowLaw.survivors(recording: true, panelOpen: true, hasCounter: true,
                                                       offersFold: true, foldSurvivesRecording: true, foldSurvivesPanel: true), [.fold])
    }

    /// La conversation telle qu'elle TOURNE : ouvrir le panneau retire le focus, donc son ⌄ est
    /// offert (`ConversationComposerFold`) — c'est sa propre loi qui dit s'il survit au panneau.
    private func conversationSurvivors(hasCounter: Bool) -> [ComposerToolbarRowLaw.Survivor] {
        ComposerToolbarRowLaw.survivors(
            recording: false, panelOpen: true, hasCounter: hasCounter,
            offersFold: ConversationComposerFold.offersFoldButton(presentation: .expanded, isComposing: false),
            foldSurvivesRecording: false, foldSurvivesPanel: ConversationComposerFold.foldSurvivesPanel)
    }

    /// Le panneau retire toujours le focus : le ⌄ de la conversation EST offert à cet instant.
    func test_conversationFold_panelOpen_isOffered_soTheLawMustDecide() {
        XCTAssertTrue(ConversationComposerFold.offersFoldButton(presentation: .expanded, isComposing: false))
    }

    /// Conversation : texte à −12, panneau ouvert ⇒ le compteur reste rendu, raison de l'envoi
    /// éteint (écran 8 de la barre) — et le ⌄ ne l'accompagne pas (écran 10, décision 19).
    func test_survivors_conversation_panelOpen_budgetExceeded_keepsOnlyTheCounter() {
        XCTAssertEqual(conversationSurvivors(hasCounter: true), [.counter])
    }

    func test_survivors_panelOpen_counterAndFold_counterFirst() {
        XCTAssertEqual(ComposerToolbarRowLaw.survivors(recording: false, panelOpen: true, hasCounter: true,
                                                       offersFold: true, foldSurvivesRecording: false, foldSurvivesPanel: true), [.counter, .fold])
    }

    /// Écran 10 (`vues/Panneau.png`) : panneau ouvert, la conversation n'a AUCUNE rangée de secours.
    func test_survivors_conversation_panelOpen_noCounter_isEmpty() {
        XCTAssertEqual(conversationSurvivors(hasCounter: false), [])
    }

    func test_survivors_foldThatDoesNotSurviveThePanel_stillSurvivesAtRestRecording() {
        XCTAssertEqual(ComposerToolbarRowLaw.survivors(recording: true, panelOpen: false, hasCounter: false,
                                                       offersFold: true, foldSurvivesRecording: true, foldSurvivesPanel: false), [.fold])
    }

    // MARK: - Replier panneau ouvert ferme le panneau

    func test_foldTap_panelOpen_closesThePanelBeforeFolding() {
        XCTAssertEqual(ComposerFoldTap.steps(panelOpen: true), [.closePanel, .fold])
    }

    func test_foldTap_panelClosed_onlyFolds() {
        XCTAssertEqual(ComposerFoldTap.steps(panelOpen: false), [.fold])
    }

    func test_bar_foldButton_followsTheFoldTapSteps() throws {
        let toolbar = try source("Meeshy/Features/Main/Components/UniversalComposerBar+Toolbar.swift")
        guard let start = toolbar.range(of: "func foldButton(_ fold: ComposerFoldControl)") else { return XCTFail("foldButton introuvable") }
        let body = toolbar[start.upperBound...].prefix(500)
        XCTAssertTrue(body.contains("ComposerFoldTap.steps(panelOpen: showAttachOptions)"), "le ⌄ consulte la loi du repli")
        XCTAssertTrue(body.contains("closeAttachMenu()"), "panneau ouvert, le repli le ferme")
    }

    // MARK: - Le champ ne change pas de disposition panneau ouvert (sans saut)

    func test_fieldMic_atRest_shows() {
        XCTAssertTrue(ComposerFieldMic.shows(voiceOffered: true, fieldFocused: false, panelOpen: false))
    }

    func test_fieldMic_keyboardUp_hides() {
        XCTAssertFalse(ComposerFieldMic.shows(voiceOffered: true, fieldFocused: true, panelOpen: false))
    }

    /// Écran 10 : le panneau tient la place du clavier, le champ garde la disposition de la saisie.
    func test_fieldMic_panelOpen_hides_likeTheKeyboard() {
        XCTAssertFalse(ComposerFieldMic.shows(voiceOffered: true, fieldFocused: false, panelOpen: true))
    }

    func test_fieldMic_voiceNotOffered_neverShows() {
        XCTAssertFalse(ComposerFieldMic.shows(voiceOffered: false, fieldFocused: false, panelOpen: false))
    }

    func test_field_readsTheMicFromTheLaw() throws {
        let field = try source("Meeshy/Features/Main/Components/UniversalComposerBar+Recording.swift")
        XCTAssertTrue(field.contains("ComposerFieldMic.shows(voiceOffered: resolvedShowVoice, fieldFocused: isFocused, panelOpen: showAttachOptions)"))
        XCTAssertFalse(field.contains("resolvedShowVoice && !isFocused"), "plus de micro décidé par le seul focus")
    }

    // MARK: - La barre CONSULTE la loi

    private func source(_ path: String) throws -> String {
        let url = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent(path)
        return AppSourceGuard.stripComments(try String(contentsOf: url, encoding: .utf8))
    }

    func test_bar_mountsTheSurvivorRow_fromTheLaw_withCounterAndFold() throws {
        let layout = try source("Meeshy/Features/Main/Components/UniversalComposerBar+Layout.swift")
        XCTAssertTrue(layout.contains("ComposerToolbarRowLaw.shows(recording: effectiveIsRecording, panelOpen: showAttachOptions)"))
        XCTAssertTrue(layout.contains("ComposerToolbarRowLaw.survivors("), "la rangée de secours se lit de la loi")
        XCTAssertFalse(layout.contains("ComposerFoldPlacement.rowDuringRecording("),
                       "plus de rang de secours propre à la prise : la loi les tient tous")
        XCTAssertTrue(layout.contains("ComposerToolbarSurvivorRow(survivors: survivors, budget: characterBudget"))
        let row = try source("Meeshy/Features/Main/Components/ComposerToolbarSurvivors.swift")
        guard let start = row.range(of: "struct ComposerToolbarSurvivorRow") else { return XCTFail("rangée de secours introuvable") }
        let body = row[start.upperBound...].prefix(700)
        XCTAssertTrue(body.contains("survivors.contains(.counter)") && body.contains("ComposerCharacterCounter("),
                      "panneau ouvert + budget dépassé ⇒ compteur rendu")
        XCTAssertTrue(body.contains("survivors.contains(.fold)"), "panneau ouvert ⇒ ⌄ rendu")
        let toolbar = try source("Meeshy/Features/Main/Components/UniversalComposerBar+Toolbar.swift")
        XCTAssertTrue(toolbar.contains("ComposerCharacterCounter(budget: characterBudget"), "un seul compteur, rangée ou secours")
    }

    /// Loi 10 : (FR) vit DANS le champ, juste après (@), y compris panneau ouvert (écrans 10 et 11).
    /// Les portes sont une COLONNE du champ, pas un calque posé sur le texte : le texte et le
    /// placeholder s'arrêtent avant elles, et le capteur du panneau ne couvre que le texte.
    func test_field_carriesTheLanguagePill_afterTheMentionDoor_besideThePanelTapCatcher() throws {
        let field = try source("Meeshy/Features/Main/Components/UniversalComposerBar+Recording.swift")
        guard let catcher = field.range(of: "if showAttachOptions {\n"),
              let doors = field.range(of: "ComposerFieldTrailingDoors(offersMentions: mentionSource != nil") else {
            return XCTFail("le capteur du panneau ou les portes du champ manquent")
        }
        XCTAssertLessThan(catcher.lowerBound, doors.lowerBound,
                          "les portes suivent le texte et son capteur : (@) et (FR) restent touchables panneau ouvert")
        XCTAssertTrue(field[doors.lowerBound...].prefix(300).contains("languageSelectorPill"), "(FR) dans le champ")
        let layout = try source("Meeshy/Features/Main/Components/UniversalComposerBar+Layout.swift")
        XCTAssertFalse(layout.contains("ComposerFieldTrailingDoors("), "plus de portes posées en calque sur le champ")
        let survivors = try source("Meeshy/Features/Main/Components/ComposerToolbarSurvivors.swift")
        guard let start = survivors.range(of: "struct ComposerFieldTrailingDoors") else {
            return XCTFail("ComposerFieldTrailingDoors introuvable")
        }
        let body = survivors[start.upperBound...].prefix(600)
        guard let mention = body.range(of: "ComposerMentionDoor("), let pill = body.range(of: "language\n") else {
            return XCTFail("(@) et (FR) doivent être dans le champ")
        }
        XCTAssertLessThan(mention.lowerBound, pill.lowerBound, "(@) juste AVANT (FR)")
        let toolbar = try source("Meeshy/Features/Main/Components/UniversalComposerBar+Toolbar.swift")
        guard let strip = toolbar.range(of: "var topToolbar: some View {"),
              let stripEnd = toolbar.range(of: "func trailingGlassDoor(") else { return XCTFail("topToolbar introuvable") }
        XCTAssertFalse(toolbar[strip.upperBound..<stripEnd.lowerBound].contains("languageSelectorPill"),
                       "la rangée d'outils ne double plus la langue")
    }
}
