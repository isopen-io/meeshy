import XCTest
import MeeshyUI
@testable import Meeshy

/// **La barre sur une ligne** (#24353) — un témoin par critère des § A, B et C de
/// `docs/product/barre-de-saisie-une-ligne/README.md`.
final class ComposerOneLineLayoutTests: XCTestCase {

    private typealias Law = ComposerOneLineLayout

    private func place(stage: Law.Stage = .short, focused: Bool = false, words: Int = 0,
                       recording: Bool = false, audioAttached: Bool = false, hasText: Bool = false,
                       editing: Bool = false, offer: Law.Offer = .everything) -> Law.Placement {
        Law.placement(Law.Context(stage: stage, fieldFocused: focused, wordCount: words, recording: recording,
                                  audioAttached: audioAttached, hasText: hasText, editing: editing, offer: offer))
    }

    // MARK: - A. La ligne au repos

    func test_placement_atRest_everyIconSitsInTheField() {
        let rest = place()
        XCTAssertTrue(rest.mic)
        XCTAssertEqual(rest.wand, .field)
        XCTAssertTrue(rest.emoji)
        XCTAssertEqual(rest.mention, .field)
        XCTAssertTrue(rest.aboveAdd.isEmpty, "A1 : une seule ligne, rien au-dessus de (+).")
        XCTAssertFalse(rest.stickerOnRight)
    }

    func test_placement_withoutFocus_fieldEndsWithThePhotoIcon() {
        XCTAssertEqual(place(focused: false).fieldEnd, .photo, "A2")
    }

    func test_placement_withFocus_languagePillReplacesThePhotoIcon() {
        XCTAssertEqual(place(focused: true, words: 3).fieldEnd, .language, "A3")
    }

    func test_placement_withFocusBeyondTenWords_languagePillLeaves() {
        XCTAssertEqual(place(stage: .long, focused: true, words: 10).fieldEnd, .language, "Dix mots : encore là.")
        XCTAssertEqual(place(stage: .long, focused: true, words: 11).fieldEnd, .none, "A4 : au-delà de 10 mots.")
    }

    /// H1 — la pastille part au seuil même où le détecteur fige la langue : un seul nombre.
    func test_languageWordLimit_isTheDetectorLockThreshold() {
        XCTAssertEqual(Law.languageWordLimit, TextAnalyzer.languageLockWordCount)
    }

    /// H2 — en modifiant un message, la langue reste modifiable quelle que soit sa longueur.
    func test_placement_editingBeyondTenWords_languagePillStays() {
        XCTAssertEqual(place(stage: .veryLong, focused: true, words: 40, editing: true).fieldEnd, .language)
    }

    func test_placement_editingWithoutFocus_keepsThePhotoIcon() {
        XCTAssertEqual(place(focused: false, words: 40, editing: true).fieldEnd, .photo)
    }

    func test_placement_hostWithoutCamera_putsNoPhotoIcon() {
        var offer = Law.Offer.everything
        offer.camera = false
        XCTAssertEqual(place(offer: offer).fieldEnd, .none, "Une icône sans action n'est pas posée.")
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
        let long = place(stage: .long, focused: true, words: 4)
        XCTAssertFalse(long.mic, "B2 : le micro part.")
        XCTAssertEqual(long.wand, .aboveAdd, "B2 : la baguette monte au-dessus de (+).")
        XCTAssertFalse(long.emoji)
        XCTAssertTrue(long.stickerOnRight, "B2 : l'emoji devient le sticker à droite.")
        XCTAssertEqual(long.mention, .field, "B2 : @ reste dans le champ.")
        XCTAssertEqual(long.fieldEnd, .language, "B2 : la langue reste dans le champ.")
        XCTAssertEqual(long.aboveAdd, [.wand])
    }

    func test_placement_veryLong_mentionRisesAboveTheWandAndFieldHoldsOnlyText() {
        for focused in [true, false] {
            let veryLong = place(stage: .veryLong, focused: focused, words: 14)
            XCTAssertEqual(veryLong.mention, .aboveAdd, "B3")
            XCTAssertEqual(veryLong.aboveAdd, [.mention, .wand], "B3 : @ au-dessus de la baguette.")
            XCTAssertTrue(veryLong.fieldHasNoIcon, "B3 : plus aucune icône dans le champ.")
        }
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
        XCTAssertFalse(Law.offersSticker(suggested: false, placement: place()))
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
        XCTAssertEqual(place(focused: true, recording: true).fieldEnd, .photo, "I5 : la photo accompagne le vocal.")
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

    func test_reduceSwipe_isPosedOnAddSendAndSticker_neverOnTheText() throws {
        let layout = try source("UniversalComposerBar+Layout.swift")
        XCTAssertTrue(layout.contains("attachButton.modifier(plusHold).modifier(reduceSwipe)"), "D1 : depuis (+)")
        XCTAssertTrue(layout.replacingOccurrences(of: " ", with: "").contains("onSend:sendFromTrailingSlot)\n.modifier(reduceSwipe)"),
                      "D1 : depuis Envoyer et le sticker")
        let field = try source("UniversalComposerBar+Recording.swift")
        XCTAssertFalse(field.contains("reduceSwipe"), "D1 : jamais depuis le texte")
        let controls = try source("ComposerOneLineControls.swift")
        XCTAssertTrue(controls.contains("\"composer.reduce\""), "D4 : VoiceOver garde « Réduire »")
    }

    // MARK: - L'appui long sur (+) (G5, J1)

    func test_plusHold_opensTheCamera_andItsReleaseDoesNotOpenThePanel() throws {
        let line = try source("UniversalComposerBar+OneLine.swift")
        XCTAssertTrue(line.contains("onHold: resolvedOnCamera.map { open in { oneLine.plusHeld = true"), "G5 : la caméra directement")
        let attachments = try source("UniversalComposerBar+Attachments.swift")
        guard let tap = attachments.range(of: "ComposerCameraPress.tapOpensCamera(longPressFired: oneLine.plusHeld)"),
              let open = attachments.range(of: "showAttachmentCarousel(true)") else { return XCTFail("le toucher de (+) ne consulte pas la garde") }
        XCTAssertLessThan(tap.lowerBound, open.lowerBound, "le relâcher d'un appui long n'ouvre pas aussi le panneau")
        let controls = try source("ComposerOneLineControls.swift")
        XCTAssertTrue(controls.contains(".accessibilityAction(named: Text(name), onHold)"), "J1 : VoiceOver a l'action nommée")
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

    @MainActor func test_emojiDoorAndStickerDoor_holdOpensTheLargeEmojiPanel() {
        let opened = ComposerDrawerSelection.emojis(keeping: ComposerDrawerSelection())
        XCTAssertEqual(opened.tab, .emoji, "C3, F2 : le panneau d'emojis en grand")
    }

    private func source(_ name: String) throws -> String {
        let url = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent("Meeshy/Features/Main/Components/\(name)")
        return AppSourceGuard.stripComments(try String(contentsOf: url, encoding: .utf8))
    }
}
