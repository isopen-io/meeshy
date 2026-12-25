import XCTest
import MeeshyUI
@testable import Meeshy

/// **La barre sur une ligne** (#24353) — un témoin par critère des § A, B et C de
/// `docs/product/barre-de-saisie-une-ligne/README.md`.
final class ComposerOneLineLayoutTests: XCTestCase {

    private typealias Law = ComposerOneLineLayout

    private func place(stage: Law.Stage = .short, focused: Bool = false, words: Int = 0,
                       recording: Bool = false, audioAttached: Bool = false, hasText: Bool? = nil,
                       editing: Bool = false, room: Int = 0, offer: Law.Offer = .everything) -> Law.Placement {
        Law.placement(Law.Context(stage: stage, fieldFocused: focused, wordCount: words, recording: recording,
                                  audioAttached: audioAttached, hasText: hasText ?? focused, editing: editing, aboveAddRoom: room, offer: offer))
    }

    /// #26168 — un seul fond sous le titre, les filtres et les images : plus clair en haut, jamais opaque.
    func test_plateVeil_panelOpen_thickensDownwardAndNeverTurnsOpaque() {
        let open = ComposerPlateLaw.veil(panelOpen: true).map(\.opacity)
        XCTAssertGreaterThan(open.first ?? 0, 0)
        XCTAssertEqual(open, open.sorted())
        XCTAssertLessThan(open.first ?? 1, open.last ?? 0)
        XCTAssertLessThan(open.last ?? 1, 1)
        XCTAssertTrue(ComposerPlateLaw.veil(panelOpen: false).allSatisfy { $0.opacity == 0 })
    }

    /// Retour porteur du 2026-12-24 : translucide ou opaque, jamais transparent. Le flou cache les mots et les formes ;
    /// le voile seul, sur un verre clair, laissait lire le fil.
    func test_plateGround_panelOpen_blursTheThreadInsteadOfShowingIt() throws {
        XCTAssertTrue(ComposerPlateLaw.blurs(panelOpen: true))
        XCTAssertFalse(ComposerPlateLaw.blurs(panelOpen: false))
        let plate = try source("ComposerPlate.swift")
        XCTAssertTrue(plate.contains("if ComposerPlateLaw.blurs(panelOpen: served.panelOpen) { shape.fill(.ultraThinMaterial) }"))
        XCTAssertFalse(plate.contains(".meeshyGlassClear("), "le verre clair ne givre pas ce qu'il couvre")
    }

    // MARK: - A. La ligne au repos

    func test_placement_atRest_everyIconSitsInTheField() {
        let rest = place()
        XCTAssertTrue(rest.mic)
        XCTAssertEqual(rest.wand, .field)
        XCTAssertEqual(rest.mention, .field)
        XCTAssertTrue(rest.aboveAdd.isEmpty, "A1 : une seule ligne, rien au-dessus de (+).")
        XCTAssertTrue(rest.stickerOnRight, "#25386 : (+) à gauche, le sticker à droite, dès le repos.")
    }

    /// #25386 — la caméra et le micro sortent du champ : deux boutons ronds à côté de lui, au repos comme au focus.
    func test_placement_cameraAndMicSitBesideTheField_atRestAndOnFocus() {
        for focused in [false, true] {
            let line = place(focused: focused, words: 1, hasText: focused)
            XCTAssertTrue(line.camera, "la caméra à côté du champ")
            XCTAssertTrue(line.mic, "le micro à côté du champ")
            XCTAssertEqual(line.besideDoors, 2)
        }
        XCTAssertEqual(place(focused: false).fieldEnd, .none, "le bout du champ ne porte plus la caméra")
    }

    func test_placement_withFocus_languagePillEndsTheField() {
        XCTAssertEqual(place(focused: true, words: 3).fieldEnd, .language, "A3")
    }

    func test_placement_withFocusBeyondTenWords_languagePillLeaves() {
        XCTAssertEqual(place(stage: .long, focused: true, words: 10).fieldEnd, .language, "Dix mots : encore là.")
        XCTAssertEqual(place(stage: .long, focused: true, words: 11).fieldEnd, .none, "A4 : au-delà de 10 mots.")
    }

    /// #26317 — sans texte ni son, la langue n'a rien à dire ; un vocal joint suffit à la montrer.
    func test_placement_languagePill_needsATextOrAVoice() {
        XCTAssertEqual(place(focused: true, hasText: false).fieldEnd, .none)
        XCTAssertEqual(place(audioAttached: true, hasText: false).fieldEnd, .language)
        XCTAssertEqual(place(recording: true, audioAttached: true).fieldEnd, .none)
    }

    /// H1 — la pastille part au seuil même où le détecteur fige la langue : un seul nombre.
    func test_languageWordLimit_isTheDetectorLockThreshold() {
        XCTAssertEqual(Law.languageWordLimit, TextAnalyzer.languageLockWordCount)
    }

    /// H2 — en modifiant un message, la langue reste modifiable quelle que soit sa longueur.
    func test_placement_editingBeyondTenWords_languagePillStays() {
        XCTAssertEqual(place(stage: .veryLong, focused: true, words: 40, editing: true).fieldEnd, .language)
    }

    func test_placement_editingWithoutFocus_keepsTheCameraBeside() {
        XCTAssertTrue(place(focused: false, words: 40, editing: true).camera)
    }

    func test_placement_hostWithoutCamera_putsNoCamera() {
        var offer = Law.Offer.everything
        offer.camera = false
        XCTAssertFalse(place(offer: offer).camera, "Une icône sans action n'est pas posée.")
        XCTAssertEqual(place(offer: offer).besideDoors, 1)
    }

    func test_sendVisible_alphabeticKeyboard_returnSendsSoSendHides() {
        XCTAssertFalse(Law.sendVisible(hasContent: true, softwareKeyboardShown: true, emojiKeyboard: false), "A5")
    }

    func test_sendVisible_noKeyboardOrEmojiKeyboard_sendShows() {
        XCTAssertTrue(Law.sendVisible(hasContent: true, softwareKeyboardShown: false, emojiKeyboard: false), "A5")
        XCTAssertTrue(Law.sendVisible(hasContent: true, softwareKeyboardShown: true, emojiKeyboard: true), "A5")
        XCTAssertFalse(Law.sendVisible(hasContent: false, softwareKeyboardShown: false, emojiKeyboard: false))
    }

    // MARK: - B. La ligne se libère

    func test_stage_thresholds_matchThePlanche() {
        XCTAssertEqual(Law.stage(characterCount: 0), .short)
        XCTAssertEqual(Law.stage(characterCount: Law.longThreshold), .short, "B1 : ≤ 12 reste court.")
        XCTAssertEqual(Law.stage(characterCount: Law.longThreshold + 1), .long, "B2")
        XCTAssertEqual(Law.stage(characterCount: Law.veryLongThreshold), .long)
        XCTAssertEqual(Law.stage(characterCount: Law.veryLongThreshold + 1), .veryLong, "B3")
        XCTAssertEqual(Law.longThreshold, 12)
        XCTAssertEqual(Law.veryLongThreshold, 60)
    }

    func test_placement_long_micLeavesWandRisesEmojiBecomesSticker() {
        let long = place(stage: .long, words: 4)
        XCTAssertFalse(long.mic, "B2 : le micro part.")
        XCTAssertEqual(long.wand, .aboveAdd, "B2 : la baguette monte au-dessus de (+).")
        XCTAssertTrue(long.stickerOnRight, "B2 : l'emoji devient le sticker à droite.")
        XCTAssertEqual(long.mention, .field, "B2 : @ reste dans le champ.")
        XCTAssertEqual(long.aboveAdd, [.wand])
    }

    func test_placement_veryLong_mentionRisesAboveTheWandAndFieldHoldsOnlyText() {
        for (focused, room) in [(false, 0), (true, 2)] {
            let veryLong = place(stage: .veryLong, focused: focused, words: 14, room: room)
            XCTAssertEqual(veryLong.mention, .aboveAdd, "B3")
            XCTAssertEqual(veryLong.aboveAdd, [.mention, .wand], "B3 : @ au-dessus de la baguette.")
            XCTAssertTrue(veryLong.fieldHasNoIcon, "B3 : plus aucune icône dans le champ.")
        }
    }

    // MARK: - Le focus seul ne change aucun contrôle (#25933)

    func test_placement_focusedEmptyField_keepsTheRestLine() {
        XCTAssertEqual(place(focused: true, hasText: false), place(), "@, baguette, photo et micro restent au focus")
    }

    func test_placement_firstCharacter_opensTheWritingLine_andClearingItBringsTheIconsBack() {
        let typing = place(focused: true, hasText: true)
        XCTAssertEqual(typing.wand, .absent)
        XCTAssertEqual(typing.mention, .absent)
        XCTAssertEqual(typing.fieldEnd, .language)
        XCTAssertEqual(place(focused: true, hasText: false).mention, .field, "le champ vidé rend ses icônes")
    }

    // MARK: - La frappe simplifie la ligne (retour porteur du 2026-12-18)

    /// Au focus, le champ ne porte plus que FR/EN : ni micro, ni baguette, ni emoji, ni @.
    func test_placement_focused_fieldHoldsOnlyTheLanguage() {
        let typing = place(focused: true, words: 2, hasText: true)
        XCTAssertTrue(typing.mic, "#25386 : le micro reste à portée, à côté du champ et hors de lui")
        XCTAssertEqual(typing.wand, .absent, "une ligne, aucune place au-dessus de (+)")
        XCTAssertEqual(typing.mention, .absent)
        XCTAssertEqual(typing.fieldEnd, .language)
        XCTAssertTrue(typing.aboveAdd.isEmpty)
    }

    /// Les autres portes reviennent AUTOUR du champ, selon la place que le texte leur fait au-dessus de (+) :
    /// la baguette d'abord, la plus proche de (+), puis @.
    func test_placement_focused_iconsRiseAboveAddAsTheFieldGrows() {
        XCTAssertEqual(place(stage: .long, focused: true, words: 4, room: 0).aboveAdd, [])
        XCTAssertEqual(place(stage: .long, focused: true, words: 4, room: 1).aboveAdd, [.wand])
        XCTAssertEqual(place(stage: .long, focused: true, words: 4, room: 2).aboveAdd, [.mention, .wand])
        XCTAssertEqual(place(stage: .long, focused: true, words: 4, room: 5).aboveAdd, [.mention, .wand])
        XCTAssertEqual(place(stage: .long, focused: true, words: 4, room: 1).mention, .absent, "jamais dans le champ au focus")
        XCTAssertTrue(place(stage: .long, focused: true, words: 4).stickerOnRight, "le texte long rend le sticker à droite")
    }

    func test_placement_focused_withoutEffects_mentionTakesTheOnlyPlace() {
        var offer = Law.Offer.everything
        offer.effects = false
        XCTAssertEqual(place(stage: .long, focused: true, words: 4, room: 1, offer: offer).aboveAdd, [.mention])
    }

    /// Une porte de 30 pt et son écart de 4 pt tiennent au-dessus de (+) quand le champ les dépasse.
    func test_aboveAddRoom_countsTheDoorsThatFitBesideTheField() {
        let side = ComposerBarMetrics.controlSide
        let slot = ComposerBarMetrics.aboveAddDoorHeight + ComposerBarMetrics.aboveAddSpacing
        XCTAssertEqual(Law.aboveAddRoom(fieldHeight: side), 0, "une ligne")
        XCTAssertEqual(Law.aboveAddRoom(fieldHeight: side + slot - 1), 0)
        XCTAssertEqual(Law.aboveAddRoom(fieldHeight: side + slot), 1)
        XCTAssertEqual(Law.aboveAddRoom(fieldHeight: side + 2 * slot), 2)
        XCTAssertEqual(Law.aboveAddRoom(fieldHeight: 0), 0)
    }

    func test_counterSpot_sitsAboveTheTrailingButtonOnlyWhenShown() {
        XCTAssertEqual(Law.counterSpot(.remaining(42)), .aboveTrailing, "B4")
        XCTAssertEqual(Law.counterSpot(.exceeded(by: 3)), .aboveTrailing, "B4")
        XCTAssertEqual(Law.counterSpot(.hidden), .hidden)
    }

    func test_stage_deletingOneCharacterAtTheThreshold_keepsTheStage() {
        XCTAssertEqual(Law.stage(characterCount: Law.longThreshold, previous: .long), .long, "B5")
        XCTAssertEqual(Law.stage(characterCount: Law.veryLongThreshold, previous: .veryLong), .veryLong, "B5")
    }

    func test_stage_deletingAWholeWord_dropsTheStage() {
        let below = Law.longThreshold - Law.hysteresis
        XCTAssertEqual(Law.stage(characterCount: below, previous: .long), .short, "B5")
        XCTAssertEqual(Law.stage(characterCount: Law.veryLongThreshold - Law.hysteresis, previous: .veryLong), .long)
        XCTAssertGreaterThanOrEqual(Law.hysteresis, 5, "Au moins un mot.")
    }

    func test_stage_clearingTheField_fallsStraightToShort() {
        XCTAssertEqual(Law.stage(characterCount: 0, previous: .veryLong), .short)
    }

    func test_stage_growing_risesAtOnce() {
        XCTAssertEqual(Law.stage(characterCount: Law.veryLongThreshold + 1, previous: .short), .veryLong)
    }

    func test_wordCount_ignoresRunsOfSpacesAndNewlines() {
        XCTAssertEqual(Law.wordCount(""), 0)
        XCTAssertEqual(Law.wordCount("  un   deux\ntrois  "), 3)
    }

    // MARK: - C. Le bouton de droite

    func test_offersSticker_suggestedWordOrLongText() {
        XCTAssertTrue(Law.offersSticker(suggested: true, placement: place()), "C1 : un mot appelle un emoji.")
        XCTAssertTrue(Law.offersSticker(suggested: false, placement: place(stage: .long)), "C1 : palier B2.")
        var noEmoji = Law.Offer.everything
        noEmoji.emoji = false
        XCTAssertFalse(Law.offersSticker(suggested: false, placement: place(offer: noEmoji)), "sans emoji servi, pas de sticker")
    }

    func test_sendVisible_yieldsTheStickerPlaceWithoutKeyboard() {
        let items = ComposerTrailingSlot.items(isRecording: false, hasSticker: true, canSend: true)
        XCTAssertEqual(ComposerSendVisibility.visible(items, softwareKeyboardShown: false, hasSticker: true), [.send], "C2")
        XCTAssertEqual(ComposerSendVisibility.visible(items, softwareKeyboardShown: true, hasSticker: true), [.sticker], "C2")
    }

    func test_visible_emojiKeyboard_keepsSendBesideIt() {
        let items = ComposerTrailingSlot.items(isRecording: false, hasSticker: false, canSend: true)
        XCTAssertEqual(ComposerSendVisibility.visible(items, softwareKeyboardShown: true, emojiKeyboard: true), [.send],
                       "A5, C2 : le clavier d'emojis n'a pas de Retour qui envoie.")
    }

    func test_isEmoji_readsTheSystemEmojiInputMode() {
        XCTAssertTrue(KeyboardObserver.isEmoji(primaryLanguage: "emoji"))
        XCTAssertFalse(KeyboardObserver.isEmoji(primaryLanguage: "fr-FR"))
        XCTAssertFalse(KeyboardObserver.isEmoji(primaryLanguage: nil))
    }

    // MARK: - Vocal (I9, I12)

    func test_placement_recording_micLeavesTheField() {
        XCTAssertFalse(place(recording: true).mic, "I2")
        XCTAssertTrue(place(focused: true, recording: true).camera, "I5 : la photo accompagne le vocal, à côté du champ.")
        XCTAssertEqual(place(focused: true, recording: true).fieldEnd, .none)
    }

    func test_placement_audioAttachedWithText_micDoesNotReturn() {
        XCTAssertFalse(place(audioAttached: true, hasText: true).mic, "I9 : un seul vocal par message.")
        XCTAssertTrue(place(audioAttached: true, hasText: false).mic)
    }

    func test_placement_longText_noMic() {
        XCTAssertFalse(place(stage: .long).mic, "I12")
    }

    // MARK: - Réduire (D1, D2, D4)

    func test_reduceSwipe_followsTheFinger_andIsBounded() {
        XCTAssertEqual(ComposerReduceSwipe.progress(translation: 0), 0)
        XCTAssertEqual(ComposerReduceSwipe.progress(translation: ComposerReduceSwipe.course / 2), 0.5, accuracy: 0.001)
        XCTAssertEqual(ComposerReduceSwipe.progress(translation: -40), 0, "un glissé vers le haut ne réduit pas")
        XCTAssertEqual(ComposerReduceSwipe.progress(translation: 400), 1)
    }

    func test_reduceSwipe_commitsBetween75And90Percent_cancelsBefore() {
        XCTAssertGreaterThanOrEqual(ComposerReduceSwipe.commitFraction, 0.75, "D2")
        XCTAssertLessThanOrEqual(ComposerReduceSwipe.commitFraction, 0.9, "D2")
        XCTAssertFalse(ComposerReduceSwipe.commits(translation: ComposerReduceSwipe.course * 0.7), "relâché avant la fin : annulé")
        XCTAssertTrue(ComposerReduceSwipe.commits(translation: ComposerReduceSwipe.course * 0.9))
    }

    /// Retour porteur du 2026-12-18 : le glissé vers le bas ne part plus du sticker ni d'Envoyer — (+) seul.
    func test_reduceSwipe_isPosedOnAddOnly_neverOnTheStickerNorTheText() throws {
        let layout = try source("UniversalComposerBar+Layout.swift")
        XCTAssertTrue(layout.contains("attachButton.modifier(plusHold).modifier(reduceSwipe)"), "D1 : depuis (+)")
        XCTAssertEqual(layout.components(separatedBy: ".modifier(reduceSwipe)").count - 1, 1, "(+) seul réduit la barre")
        let field = try source("UniversalComposerBar+Recording.swift")
        XCTAssertFalse(field.contains("reduceSwipe"), "D1 : jamais depuis le texte")
        let controls = try source("ComposerOneLineControls.swift")
        XCTAssertTrue(controls.contains("\"composer.reduce\""), "D4 : VoiceOver garde « Réduire »")
    }

    // MARK: - L'appui long sur (+) (G5, J1)

    func test_plusHold_opensTheCamera_andItsReleaseDoesNotOpenThePanel() throws {
        let line = try source("UniversalComposerBar+OneLine.swift")
        XCTAssertTrue(line.contains("onHold: resolvedOnCamera.map { open in { oneLine.plusHold.fire(); onAnyInteraction?(); open() } }"),
                      "G5 : la caméra directement")
        XCTAssertTrue(line.contains("guard ComposerVoiceBandLaw.photoDoor(recording: effectiveIsRecording) == .camera else {")
                      && line.contains("return .library(onBegan: { oneLine.plusHold.pressBegan() }, onHold: onPhotoLibrary.map { open in { oneLine.plusHold.fire(); onAnyInteraction?(); open() } })"),
                      "#24927 : pendant une prise, la caméra prendrait le micro, l'appui long ouvre la photothèque")
        let attachments = try source("UniversalComposerBar+Attachments.swift")
        guard let tap = attachments.range(of: "guard !oneLine.plusHold.consumesTap() else { return }"),
              let open = attachments.range(of: "showAttachmentCarousel(true)") else { return XCTFail("le toucher de (+) ne consulte pas la garde") }
        XCTAssertLessThan(tap.lowerBound, open.lowerBound, "le relâcher d'un appui long n'ouvre pas aussi le panneau")
        let controls = try source("ComposerOneLineControls.swift")
        XCTAssertTrue(controls.contains(".accessibilityAction(named: Text(name), onHold)"), "J1 : VoiceOver a l'action nommée")
    }

    // MARK: - Un menu de la ligne garde le focus (#24546)

    /// Le champ perd le focus quand le menu de langue s'ouvre : la ligne reste au focus, sans quoi la
    /// photo reviendrait et la porte de langue — donc son menu — partirait sous le doigt.
    func test_menuFocus_focusLostAsTheMenuOpens_lineStaysEngaged() {
        var focus = ComposerLineMenuFocus()
        focus.focusChanged(true)
        focus.focusChanged(false)
        XCTAssertTrue(focus.engaged(fieldFocused: false), "l'écho du focus perdu")
        focus.rowAppeared(fieldFocused: false)
        focus.rowAppeared(fieldFocused: false)
        focus.echoEnded()
        XCTAssertTrue(focus.engaged(fieldFocused: false), "le menu ouvert retient la ligne")
        XCTAssertFalse(focus.handsFocusBack, "pas tant qu'une rangée se montre")
    }

    func test_menuFocus_menuOpenedWhileFocused_handsTheFocusBackOnlyOnceEveryRowIsGone() {
        var focus = ComposerLineMenuFocus()
        focus.rowAppeared(fieldFocused: true)
        focus.rowAppeared(fieldFocused: true)
        focus.focusChanged(false)
        focus.echoEnded()
        focus.rowDisappeared()
        XCTAssertFalse(focus.handsFocusBack, "un sous-menu remplace encore son parent")
        focus.rowDisappeared()
        XCTAssertTrue(focus.handsFocusBack)
        focus.focusChanged(true)
        XCTAssertFalse(focus.handsFocusBack, "le champ a retrouvé le focus")
    }

    /// Le champ ne retrouve pas le focus : la ligne repasse au repos.
    func test_menuFocus_release_returnsTheLineToRest() {
        var focus = ComposerLineMenuFocus()
        focus.rowAppeared(fieldFocused: true)
        focus.focusChanged(false)
        focus.echoEnded()
        focus.rowDisappeared()
        focus.release()
        XCTAssertFalse(focus.engaged(fieldFocused: false))
    }

    /// Un menu ouvert au repos (sans focus) ne met pas la ligne au focus.
    func test_menuFocus_menuOpenedAtRest_neverEngagesTheLine() {
        var focus = ComposerLineMenuFocus()
        focus.rowAppeared(fieldFocused: false)
        XCTAssertFalse(focus.engaged(fieldFocused: false))
        focus.rowDisappeared()
        XCTAssertFalse(focus.handsFocusBack)
    }

    // MARK: - Un appui long n'est jamais AUSSI un toucher (retour porteur du 2026-12-18)

    func test_holdLatch_releaseAfterAHold_isNotATap_howeverLongTheFingerStays() {
        let start = Date(timeIntervalSince1970: 1_000)
        var latch = ComposerHoldLatch()
        latch.pressBegan(now: start)
        XCTAssertFalse(latch.consumesTap(), "sans appui long, le toucher passe")
        latch.pressBegan(now: start)
        latch.fire(now: start.addingTimeInterval(0.5))
        XCTAssertTrue(latch.consumesTap(), "le relâcher de l'appui long est mangé, même dix secondes plus tard")
        XCTAssertFalse(latch.consumesTap(), "une seule fois : le toucher suivant passe")
    }

    /// Le bouton n'a pas reçu le relâcher (l'appui long a ouvert une feuille) : le prochain appui réarme le toucher.
    func test_holdLatch_aNewPress_clearsAStaleHold() {
        let start = Date(timeIntervalSince1970: 1_000)
        var latch = ComposerHoldLatch()
        latch.fire(now: start)
        latch.pressBegan(now: start.addingTimeInterval(2))
        XCTAssertFalse(latch.consumesTap())
    }

    /// Un signal de début d'appui qui arrive avec la fin de l'appui long ne réarme pas le toucher.
    func test_holdLatch_aBeganSignalRightAfterTheHold_keepsTheLatch() {
        let start = Date(timeIntervalSince1970: 1_000)
        var latch = ComposerHoldLatch()
        latch.fire(now: start)
        latch.pressBegan(now: start.addingTimeInterval(0.05))
        XCTAssertTrue(latch.consumesTap())
    }

    /// Les boutons à deux gestes de la barre passent tous par le loquet — le sticker suggéré n'en avait aucun.
    func test_everyHoldButtonOfTheBar_readsTheLatch() throws {
        let sticker = try source("ComposerSuggestedStickerButton.swift")
        XCTAssertTrue(sticker.contains("guard !hold.consumesTap() else { return }"), "le sticker suggéré")
        let controls = try source("ComposerOneLineControls.swift")
        XCTAssertTrue(controls.contains("guard !hold.consumesTap() else { return }"), "ComposerHoldButton")
        let toolbar = try source("UniversalComposerBar+Toolbar.swift")
        XCTAssertTrue(toolbar.contains("guard !hold.consumesTap() else { return }"), "la porte caméra")
        XCTAssertFalse(controls.contains("held = false"), "le début d'un appui passe par le loquet")
    }

    // MARK: - Le point violet (D3)

    func test_pending_anyWaitingContent_lightsTheDot() {
        XCTAssertFalse(Law.pending(hasContent: false, recording: false, replying: false))
        XCTAssertTrue(Law.pending(hasContent: true, recording: false, replying: false), "texte ou pièce jointe")
        XCTAssertTrue(Law.pending(hasContent: false, recording: true, replying: false), "vocal")
        XCTAssertTrue(Law.pending(hasContent: false, recording: false, replying: true), "réponse")
    }

    func test_pendingDot_risesFromTheBar_toTheReducedButton() throws {
        let field = try source("UniversalComposerBar+Recording.swift")
        XCTAssertTrue(field.contains(".preference(key: ComposerPendingContentKey.self"), "la barre dit qu'un contenu attend")
        let fold = try source("CommentComposerFold.swift")
        XCTAssertTrue(fold.contains(".onPreferenceChange(ComposerPendingContentKey.self)"), "le repli l'écoute")
        XCTAssertTrue(fold.contains("if pending { ComposerPendingDot() }"), "le bouton réduit porte le point")
        XCTAssertTrue(fold.contains(".fill(MeeshyColors.indigo500)"), "violet, la couleur de la marque")
    }

    // MARK: - Le sticker de droite (C1, C3)

    func test_stickerOnTheRight_givesWayToSend_withoutKeyboard() {
        let items = ComposerTrailingSlot.items(isRecording: false, hasSticker: true, canSend: true)
        XCTAssertEqual(ComposerSendVisibility.visible(items, softwareKeyboardShown: true, hasSticker: true), [.sticker],
                       "C1 : clavier alphabétique, le sticker garde la place")
        XCTAssertEqual(ComposerSendVisibility.visible(items, softwareKeyboardShown: false, hasSticker: true), [.send],
                       "C2 : sans clavier, Envoyer")
    }

    /// Retour porteur (#24592) : la ligne n'a plus de porte emoji ; la rangée naît du texte tapé ou du clavier
    /// emoji, que la bande observe.
    func test_line_hasNoEmojiDoor_theBandReadsTheEmojiKeyboard() throws {
        XCTAssertFalse(try source("UniversalComposerBar+OneLine.swift").contains("var emojiDoor"))
        XCTAssertFalse(try source("UniversalComposerBar+Recording.swift").contains("emojiDoor"))
        let band = try source("ComposerFieldBand.swift")
        XCTAssertTrue(band.contains("railOpen: railOpen || keyboard.isEmojiKeyboard"))
        let layout = try source("UniversalComposerBar+Layout.swift")
        XCTAssertTrue(layout.contains("railOpen: oneLine.emojiRail,\n                              keyboard: ownKeyboard.observer(host: hostKeyboard),"),
                      "la bande lit le même clavier qu'Envoyer")
    }

    @MainActor func test_stickerDoor_holdOpensTheLargeEmojiPanel() {
        let opened = ComposerDrawerSelection.emojis(keeping: ComposerDrawerSelection())
        XCTAssertEqual(opened.tab, .emoji, "C3, F2 : le panneau d'emojis en grand")
    }

    // MARK: - #25712 — transparente au repos comme au focus, une plaque sous une bande

    private typealias Plate = ComposerPlateLaw

    func test_plate_nothingOpenWithTheLine_isHidden() {
        XCTAssertFalse(Plate.isShown(.init()))
    }

    func test_plate_anythingOpenWithTheLine_isShown() {
        let opened: [Plate.Context] = [.init(recording: true), .init(panelOpen: true), .init(quoted: true),
                                       .init(attached: true), .init(bandOpen: true)]
        for context in opened {
            XCTAssertTrue(Plate.isShown(context), "\(context)")
        }
    }

    func test_plate_bandKey_oneOpenBandIsEnough() {
        var value = ComposerBandOpenKey.defaultValue
        XCTAssertFalse(value)
        ComposerBandOpenKey.reduce(value: &value) { true }
        ComposerBandOpenKey.reduce(value: &value) { false }
        XCTAssertTrue(value)
    }

    /// Ni le focus ni le texte tapé n'appellent la plaque : la barre ne les lui dit pas.
    func test_plate_ignoresFocusAndTypedText() throws {
        let line = try source("UniversalComposerBar+OneLine.swift")
        let context = try XCTUnwrap(line.components(separatedBy: "var plateContext: ComposerPlateLaw.Context {").dropFirst().first?.components(separatedBy: "\n").first)
        XCTAssertFalse(context.contains("isFocused"))
        XCTAssertFalse(context.contains("hasText"))
        XCTAssertFalse(context.contains("hasContent"))
    }

    /// #26168 : la barre et le panneau reposent sur UN fond, celui de la plaque ; ils se voient et s'effacent ensemble.
    func test_plate_panelAndBarShareOneGround_andFadeTogether() throws {
        let attachments = try source("UniversalComposerBar+Attachments.swift")
        let start = try XCTUnwrap(attachments.range(of: "var attachmentCarouselPanel: some View {"))
        let end = try XCTUnwrap(attachments.range(of: "func addPanelWiring(", range: start.upperBound..<attachments.endIndex))
        let panel = attachments[start.upperBound..<end.lowerBound]
        XCTAssertFalse(panel.contains(".background("), "un fond à lui dessine une couture sous la zone de saisie")
        XCTAssertTrue(panel.contains(".opacity(panelFades ? 0 : 1)"))
        XCTAssertTrue(try source("UniversalComposerBar+OneLine.swift").contains("panelOpen: showAttachOptions && !panelFades, quoted:"))
        XCTAssertTrue(try source("UniversalComposerBar+Layout.swift").contains("horizontalInset(panelOpen: showAttachOptions && !panelFades,"))
    }

    /// #25553 : (+), micro, champ, caméra, sticker ; le champ prend toute la largeur restante, au repos comme au focus.
    func test_bar_micLeadsTheField_andTheFieldTakesTheRemainingWidth() throws {
        let layout = try source("UniversalComposerBar+Layout.swift")
        let order = ["attachButton.modifier(plusHold)", "besideDoor(.leading)", "textInputField", "besideDoor(.trailing)", "ComposerTrailingActions("]
        let places = order.compactMap { layout.range(of: $0)?.lowerBound }
        XCTAssertEqual(places.count, order.count)
        XCTAssertEqual(places, places.sorted())
        XCTAssertTrue(layout.contains("oneLine.aboveAddRoom = $0 }.frame(maxWidth: .infinity)"))
        XCTAssertTrue(layout.contains(".padding(.trailing, ComposerBarMetrics.addFieldGap - ComposerBarMetrics.rowSpacing)"))
        XCTAssertFalse(try source("ComposerPlate.swift").contains("fieldShare"), "le champ ne se resserre plus au repos")
    }

    /// #25491 : le sticker suggéré joue son film quand il est animé (la vue le fige sous Réduire les animations).
    func test_suggestedSticker_playsItsAnimation() throws {
        let sticker = try source("ComposerSuggestedStickerButton.swift")
        XCTAssertTrue(sticker.contains("animates: true"))
        XCTAssertFalse(sticker.contains("animates: false"))
    }

    /// La barre lit la loi : la plaque s'efface sans bande, et le sticker est un bouton rond de verre comme (+).
    func test_bar_readsThePlateLaw_andTheStickerFloatsAsAGlassDisc() throws {
        XCTAssertTrue(try source("UniversalComposerBar+Layout.swift").contains("ComposerPlate(context: plateContext"))
        XCTAssertTrue(try source("ComposerFieldBand.swift").contains(".preference(key: ComposerBandOpenKey.self, value: occupant != .empty)"))
        let layout = try source("UniversalComposerBar+Layout.swift")
        XCTAssertTrue(layout.contains("aboveAddColumn.modifier(ComposerFloatingGlass())"), "les portes au-dessus de (+) restent lisibles sans plaque")
        let field = try source("UniversalComposerBar+Recording.swift")
        XCTAssertFalse(field.contains("ComposerMicHoldDoor("), "#25386 : le micro n'est plus dans le champ")
        XCTAssertFalse(try source("UniversalComposerBar+OneLine.swift").contains("case .photo"), "#25386 : la caméra n'est plus au bout du champ")
        let side = try source("ComposerFieldSideDoors.swift")
        XCTAssertTrue(side.contains("case .trailing: if placement.camera { cameraDoor") && side.contains("case .leading: if placement.mic { ComposerMicHoldDoor("))
        XCTAssertTrue(layout.contains("besideDoor(.trailing)"), "la caméra se pose dans la rangée, entre le champ et le sticker")
        let trailing = try source("ComposerSendButton.swift")
        XCTAssertTrue(trailing.contains("ComposerStickerDisc(symbol:"))
        XCTAssertTrue(trailing.contains(".meeshyGlass(in: Circle(), tone: .theme, isInteractive: true)"))
        XCTAssertTrue(trailing.contains("MeeshyControlSize.tapTarget"), "la cible reste de 44 pt")
    }

    private func source(_ name: String) throws -> String {
        let url = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent("Meeshy/Features/Main/Components/\(name)")
        return AppSourceGuard.stripComments(try String(contentsOf: url, encoding: .utf8))
    }
}
