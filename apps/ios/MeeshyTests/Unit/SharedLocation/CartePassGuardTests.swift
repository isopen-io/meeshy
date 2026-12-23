import XCTest
@testable import Meeshy

/// #25808 — passe d'interface de la carte et de la position partagée (#21517) : le mouvement passe par les jetons de
/// K26, le verre par le kit, l'issue d'un geste se dit à côté de lui, et le bouton d'un média porte son état.
@MainActor
final class CartePassGuardTests: XCTestCase {

    private func code(_ path: String) throws -> String {
        AppSourceGuard.stripComments(try AppSourceGuard.unit(path))
    }

    private func sdkCode(_ path: String) throws -> String {
        let url = AppSourceGuard.appRoot.appendingPathComponent("../../" + path).standardizedFileURL
        return AppSourceGuard.stripComments(try String(contentsOf: url, encoding: .utf8))
    }

    private static let motionFiles = [
        "Meeshy/Features/UnifiedMap/UnifiedMapScreen.swift",
        "Meeshy/Features/UnifiedMap/UnifiedMapKindChips.swift",
        "Meeshy/Features/UnifiedMap/UnifiedMapPersonCardRow.swift",
        "Meeshy/Features/Together/TogetherOverlay.swift",
        "Meeshy/Features/Lens/Row/LentilleConversationRow.swift",
    ]

    func test_touchedViews_neverRedeclareASpringOrAnEase() throws {
        for path in Self.motionFiles {
            let source = try code(path)
            XCTAssertFalse(source.contains(".spring("), "\(path) : un ressort redéclaré au lieu d'un jeton K26")
            XCTAssertFalse(source.contains(".easeOut(duration:"), "\(path) : un fondu redéclaré au lieu d'un jeton K26")
            XCTAssertFalse(source.contains(".easeInOut("), "\(path) : un fondu redéclaré au lieu d'un jeton K26")
        }
    }

    func test_zonePanel_travelsByTheKitAndFadesUnderReduceMotion() throws {
        let screen = try code("Meeshy/Features/UnifiedMap/UnifiedMapScreen.swift")

        XCTAssertTrue(screen.contains(".meeshyMotion(.travel, value: model.zone != nil)"))
        XCTAssertTrue(screen.contains(".meeshyTransition(.move(edge: .trailing))"))
        XCTAssertFalse(screen.contains(".transition(.move(edge: .trailing))"))
    }

    func test_focalPiece_revealsAndReactsByTheMorphToken() throws {
        let block = try code("Meeshy/Features/Focal/Row/FocalAttachmentBlock.swift")

        XCTAssertFalse(block.contains("withAnimation(.spring("))
        XCTAssertEqual(block.components(separatedBy: "meeshyWithMotion(.morph, reduceMotion: reduceMotion)").count - 1, 2)
        XCTAssertTrue(block.contains("MeeshyBadge(.count(attachment.viewOnceCount)"))
    }

    func test_handDrawnMaterials_leaveTheChipsAndTogether() throws {
        let sources = try [
            "Meeshy/Features/UnifiedMap/UnifiedMapKindChips.swift",
            "Meeshy/Features/Together/TogetherOverlay.swift",
            "Meeshy/Features/Together/TogetherPlayerCard.swift",
        ].map(code)

        for source in sources {
            XCTAssertFalse(source.contains(".ultraThinMaterial"))
            XCTAssertFalse(source.contains(".regularMaterial"))
            XCTAssertTrue(source.contains(".meeshyGlass(in:"))
        }
    }

    func test_togetherBanner_isAKitButtonPair_onTintedGlass() throws {
        let overlay = try code("Meeshy/Features/Together/TogetherOverlay.swift")

        XCTAssertTrue(overlay.contains("MeeshyButtonPair"))
        XCTAssertTrue(overlay.contains("\"together.join\""))
        XCTAssertTrue(overlay.contains("\"together.decline\""))
        XCTAssertFalse(overlay.contains("Capsule().fill(Color.white)"))
        XCTAssertTrue(overlay.contains(".meeshyMotion(.rise, value: TogetherOverlayPhase(state: center.state))"))
    }

    func test_togetherPlayer_mountsOneKitMediaControl_andNoSpinner() throws {
        let card = try code("Meeshy/Features/Together/TogetherPlayerCard.swift")

        XCTAssertTrue(card.contains("MeeshyMediaTransferControl("))
        XCTAssertTrue(card.contains("TogetherMediaControl.state(for: surface.phase)"))
        XCTAssertFalse(card.contains("ProgressView("))
        XCTAssertTrue(card.contains("\"together.playPause\""))
    }

    func test_talkieTap_saysTheHoldNextToTheDisc_onBothHosts() throws {
        for path in ["Meeshy/Features/UnifiedMap/UnifiedMapPersonCard.swift",
                     "Meeshy/Features/SharedLocation/Map/PersonLocationCard.swift"] {
            let source = try code(path)
            XCTAssertTrue(source.contains("TalkieTapHint.note(heldAt: talkieHeldAt"), path)
            XCTAssertTrue(source.contains(".modifier(AnchoredOutcomeNoteModifier(note: $talkieNote))"), path)
            XCTAssertFalse(source.contains("showNotice(ProfileTalkieWording.hold)"), path)
        }
    }

    func test_anchoredNote_neverCatchesATouch() throws {
        let note = try code("Meeshy/Features/SharedLocation/AnchoredOutcomeNote.swift")

        XCTAssertTrue(note.contains(".allowsHitTesting(false)"))
        XCTAssertTrue(note.contains(".offset(x: horizontalShift)"), "la note se décale pour rester dans sa fenêtre")
        XCTAssertTrue(note.contains(".meeshyPopTransition(anchor: .bottom)"))
        XCTAssertTrue(note.contains("announces: true"))
    }

    func test_stopSharing_hasOneSite_andNoToastWhileTheSheetIsOpen() throws {
        let sheet = try code("Meeshy/Features/SharedLocation/Map/ShareMyLocationSheet.swift")
        let row = try code("Meeshy/Features/SharedLocation/ProfileShareLocationRow.swift")

        for source in [sheet, row] {
            XCTAssertTrue(source.contains("SharedLocationStop.run("))
            XCTAssertFalse(source.contains("center.stopSharing(with:"))
            XCTAssertFalse(source.contains("showNotice(ShareLocationWording.problem(.withdrawalPending))"))
        }
        XCTAssertTrue(row.contains("InlineOutcomeNote(note: $stopNote)"))
        XCTAssertTrue(sheet.contains("InlineOutcomeNote(note: $outcomeNote)"))
    }

    func test_outcomes_stayNextToTheirGesture_insteadOfAGlobalToast() throws {
        let cases: [(String, String)] = [
            ("Meeshy/Features/UnifiedMap/UnifiedMapSelfCard.swift", ".modifier(AnchoredOutcomeNoteModifier(note: $ghostNote))"),
            ("Meeshy/Features/SharedLocation/Map/BloodLocationSheet.swift", "InlineOutcomeNote(note: $stopNote)"),
            ("Meeshy/Features/LocalTime/LocalTimeSharingSettingsSection.swift", "InlineOutcomeNote(note: $saveNote)"),
        ]
        for (path, expected) in cases {
            XCTAssertTrue(try code(path).contains(expected), "\(path) : \(expected)")
        }
        XCTAssertFalse(try code("Meeshy/Features/UnifiedMap/UnifiedMapScreen.swift").contains("ProfileActionsCopy.ghostFailed"))
        XCTAssertFalse(try code("Meeshy/Features/SharedLocation/Map/BloodLocationSheet.swift").contains("FeedbackToastManager"))
        XCTAssertFalse(try code("Meeshy/Features/LocalTime/LocalTimeSharingSettingsSection.swift").contains("FeedbackToastManager"))
    }

    /// #25932 — un message ou une demande envoyés à quelqu'un se disent dans la pilule de la Dynamic Island, jamais sous
    /// le composant : la fenêtre de la pilule passe au-dessus des feuilles.
    func test_sentGestures_sayTheirOutcomeInThePill() throws {
        for path in ["UnifiedMap/UnifiedMapKnownCard.swift", "Together/ProfileSendContentSheet.swift",
                     "Together/ProfileTogetherRow.swift", "SharedLocation/Map/BloodLocationSheet.swift",
                     "Battery/ProfileBatteryRow.swift", "Contacts/FriendPreview.swift", "Contacts/ProfileQuickComposer.swift",
                     "RelationCheck/RelationCheckGestures.swift", "LocationAsk/LocationKnownPins.swift"] {
            XCTAssertTrue(try code("Meeshy/Features/\(path)").contains("GestureOutcomePill.show("), path)
        }
        for path in ["UnifiedMap/UnifiedMapKnownCard.swift", "Together/ProfileSendContentSheet.swift",
                     "Together/ProfileTogetherRow.swift"] {
            XCTAssertFalse(try code("Meeshy/Features/\(path)").contains("OutcomeNote"), path)
        }
    }

    func test_knownCard_withdrawLivesBehindMore_andSharesTheRowVocabulary() throws {
        let card = try code("Meeshy/Features/UnifiedMap/UnifiedMapKnownCard.swift")

        XCTAssertTrue(card.contains("Button(role: .destructive, action: onWithdraw)"))
        XCTAssertTrue(card.contains("\"unifiedMap.known.withdraw\""))
        XCTAssertTrue(card.contains("if canWithdraw { overflowMenu }"))
        XCTAssertTrue(card.contains("UnifiedMapSizing.cardAvatar"))
        XCTAssertTrue(card.contains("UnifiedMapSizing.cardSpacing"))
        XCTAssertFalse(card.contains("\"bubble.left.fill\""))
        XCTAssertFalse(card.contains("\"phone.fill\""))
    }

    func test_groupPin_isTheKitCluster() throws {
        let grouping = try code("Meeshy/Features/SharedLocation/Map/LocationMapGrouping.swift")

        XCTAssertTrue(grouping.contains("MeeshyPinCluster("))
        XCTAssertFalse(grouping.contains("Circle().fill(MeeshyColors.brandPrimary)"))
        XCTAssertTrue(grouping.contains("\"locationMap.group\""))
    }

    func test_mapChromes_drawTheirButtonsAtTheUnifiedMapSize() throws {
        for path in ["Meeshy/Features/SharedLocation/Map/BloodLocationScreen.swift",
                     "Meeshy/Features/SharedLocation/Map/PersonLocationMapScreen.swift"] {
            let source = try code(path)
            XCTAssertTrue(source.contains("UnifiedMapSizing.chromeButton"), path)
            XCTAssertFalse(source.contains("size: .s44, action: { dismiss() })"), path)
        }
    }

    func test_liveSendDurations_openOnThePlane_notAtTheBottomOfTheGrid() throws {
        let picker = try code("Meeshy/Features/SharedLocation/Map/ShareMyLocationRecipientPicker.swift")

        XCTAssertFalse(picker.contains(".confirmationDialog("))
        XCTAssertTrue(picker.contains("ForEach(LiveLocationShareOffer.durations"))
        XCTAssertTrue(picker.contains("LiveLocationDirectSend.run("))
    }

    func test_resumeThread_isAKitButton_inTheAgentColour() throws {
        let summary = try code("Meeshy/Features/Focal/Summary/LivingSummaryView.swift")

        XCTAssertTrue(summary.contains("MeeshyButton("))
        XCTAssertTrue(summary.contains("tint: MeeshyColors.indigo500, action: onResumeThread"))
        XCTAssertFalse(summary.contains(".background(Capsule().fill(MeeshyColors.indigo500))"))
    }

    func test_locationThumbnail_revealsThroughTheKitZone() throws {
        let view = try sdkCode("packages/MeeshySDK/Sources/MeeshyUI/Location/LocationMessageView.swift")

        XCTAssertTrue(view.contains("MeeshyRevealZone(isRevealed: thumbnail != nil)"))
    }
}
