import XCTest
import SwiftUI
import MeeshyUI
@testable import Meeshy

/// La loi de l'aperçu d'appui long d'une conversation (#17242) : grande carte
/// et menu compact au repos, menu qu'on tire vers le haut, carte qui se réduit
/// d'autant, cran conclu au lâcher.
final class ConversationPeekLayoutTests: XCTestCase {

    private func makeLayout(
        availableHeight: CGFloat = 800,
        availableWidth: CGFloat = 430,
        compactMenuHeight: CGFloat = 100,
        naturalMenuHeight: CGFloat = 500
    ) -> ConversationPeekLayout {
        ConversationPeekLayout(
            availableHeight: availableHeight,
            availableWidth: availableWidth,
            compactMenuHeight: compactMenuHeight,
            naturalMenuHeight: naturalMenuHeight
        )
    }

    // MARK: - Au repos

    func test_cardHeight_atRest_takesTheLargestShareOfTheScreen() {
        let layout = makeLayout()
        XCTAssertGreaterThan(layout.cardHeight(progress: 0), layout.menuHeight(progress: 0) * 5)
    }

    // MARK: - Plus petit que l'écran (#17274)

    func test_cardHeight_atRest_isEightyPercentOfWhatTheScreenOffers() {
        let offered: CGFloat = 800 - ConversationPeekLayout.spacing - 100
        XCTAssertEqual(makeLayout().cardHeight(progress: 0), offered * 0.8, accuracy: 0.001)
    }

    func test_cardWidth_isEightyPercentOfTheWidthBetweenTheMargins() {
        XCTAssertEqual(makeLayout(availableWidth: 430).cardWidth, (430 - 2 * ConversationPeekLayout.sideMargin) * 0.8, accuracy: 0.001)
    }

    func test_cardWidth_isCapped_onAWideWindow() {
        XCTAssertEqual(makeLayout(availableWidth: 1_200).cardWidth, ConversationPeekLayout.maximumWidth * 0.8, accuracy: 0.001)
    }

    func test_menuWidth_isEightyPercentOfItsFormerWidth_compactAsExpanded_andMatchesTheCard() {
        let layout = makeLayout(availableWidth: 430)
        XCTAssertEqual(layout.menuWidth, (430 - 2 * ConversationPeekLayout.sideMargin) * 0.8, accuracy: 0.001)
        XCTAssertEqual(layout.menuWidth, layout.cardWidth)
    }

    func test_theStack_leavesTheListVisibleAroundIt_aVeilToTouchToClose() {
        let layout = makeLayout()
        XCTAssertGreaterThan(layout.verticalSlack, 44)
        XCTAssertEqual(layout.stackHeight + layout.verticalSlack, 800, accuracy: 0.001)
        XCTAssertGreaterThanOrEqual(430 - layout.menuWidth, 2 * 44)
    }

    // MARK: - Tirer le menu

    func test_menuHeight_atFullProgress_showsAllItsContent() {
        XCTAssertEqual(makeLayout().menuHeight(progress: 1), 500)
    }

    func test_progress_drivesBothHeights_theCardShrinksByWhatTheMenuGains() {
        let layout = makeLayout()
        let total = layout.menuHeight(progress: 0.5) + layout.cardHeight(progress: 0.5)
        XCTAssertEqual(total, layout.stackHeight - ConversationPeekLayout.spacing, accuracy: 0.001)
        XCTAssertEqual(total, layout.menuHeight(progress: 0) + layout.cardHeight(progress: 0), accuracy: 0.001)
        XCTAssertEqual(layout.menuHeight(progress: 0.5), 300, accuracy: 0.001)
    }

    func test_expandedMenu_neverShrinksTheCardUnderAFewMessages_andScrollsBeyond() {
        let layout = makeLayout(availableHeight: 600, naturalMenuHeight: 900)
        XCTAssertEqual(layout.cardHeight(progress: 1), ConversationPeekLayout.minimumCardHeight, accuracy: 0.001)
        XCTAssertTrue(layout.menuOverflows)
        XCTAssertFalse(makeLayout().menuOverflows)
    }

    func test_pullingUp_followsTheFinger_frameByFrame() {
        let layout = makeLayout()
        XCTAssertEqual(layout.progress(from: .compact, translation: -100), 0.25, accuracy: 0.001)
        XCTAssertEqual(layout.progress(from: .compact, translation: -200), 0.5, accuracy: 0.001)
    }

    func test_comingBackBeforeRelease_restoresTheStartingDetent() {
        let layout = makeLayout()
        XCTAssertEqual(layout.progress(from: .compact, translation: 0), 0)
        XCTAssertEqual(layout.progress(from: .expanded, translation: 0), 1)
    }

    func test_progress_isClamped_beyondTheCourse() {
        let layout = makeLayout()
        XCTAssertEqual(layout.progress(from: .compact, translation: -1_000), 1)
        XCTAssertEqual(layout.progress(from: .compact, translation: 300), 0)
        XCTAssertEqual(layout.progress(from: .expanded, translation: -50), 1)
    }

    func test_pullingDown_fromExpanded_closesTheMenuBackToCompact() {
        XCTAssertEqual(makeLayout().progress(from: .expanded, translation: 400), 0)
    }

    // MARK: - Le lâcher conclut

    func test_settle_beyondHalfTheCourse_concludesExpanded() {
        XCTAssertEqual(makeLayout().settle(from: .compact, predictedEndTranslation: -220), .expanded)
    }

    func test_settle_underHalfTheCourse_concludesCompact() {
        XCTAssertEqual(makeLayout().settle(from: .compact, predictedEndTranslation: -150), .compact)
    }

    func test_settle_aFlickUp_concludesExpanded_throughItsProjection() {
        let layout = makeLayout()
        XCTAssertEqual(layout.progress(from: .compact, translation: -60), 0.15, accuracy: 0.001)
        XCTAssertEqual(layout.settle(from: .compact, predictedEndTranslation: -360), .expanded)
    }

    func test_settle_aSmallPullDown_fromExpanded_isCancelled() {
        XCTAssertEqual(makeLayout().settle(from: .expanded, predictedEndTranslation: 120), .expanded)
    }

    func test_settle_withoutCourse_keepsTheStartingDetent() {
        let layout = makeLayout(compactMenuHeight: 120, naturalMenuHeight: 120)
        XCTAssertEqual(layout.travel, 0)
        XCTAssertEqual(layout.settle(from: .compact, predictedEndTranslation: -500), .compact)
        XCTAssertEqual(layout.progress(from: .compact, translation: -500), 0)
    }

    // MARK: - Accessibilité

    func test_openingDetent_isExpanded_whenEveryActionMustBeReachableWithoutTheGesture() {
        XCTAssertEqual(ConversationPeekDetent.opening(prefersAllActions: true), .expanded)
        XCTAssertEqual(ConversationPeekDetent.opening(prefersAllActions: false), .compact)
    }

    func test_toggled_switchesBetweenTheTwoDetents() {
        XCTAssertEqual(ConversationPeekDetent.compact.toggled, .expanded)
        XCTAssertEqual(ConversationPeekDetent.expanded.toggled, .compact)
    }

    // MARK: - Ce qu'un glissement sur la carte pilote

    func test_cardRoute_pullingDownFromCompact_morphsTheCardIntoAChip() {
        XCTAssertEqual(ConversationPeekCardRoute.resolve(startDetent: .compact, translation: 12), .chipMorph)
    }

    /// Tirer la CARTE vers le bas la comprime en ligne quel que soit le cran :
    /// relâchée sous le seuil, elle revient, et le menu reste tel qu'il était
    /// (cran, panneau « Déplacer vers… » et ses rangées). Le cran se règle par
    /// la poignée et le menu, jamais par la carte tirée vers le bas.
    func test_cardRoute_pullingDownFromExpanded_alsoMorphsTheCard_leavingTheMenuAsItWas() {
        XCTAssertEqual(ConversationPeekCardRoute.resolve(startDetent: .expanded, translation: 12), .chipMorph)
    }

    func test_cardRoute_pullingUp_drivesTheDetent() {
        XCTAssertEqual(ConversationPeekCardRoute.resolve(startDetent: .compact, translation: -12), .detent)
        XCTAssertEqual(ConversationPeekCardRoute.resolve(startDetent: .expanded, translation: -12), .detent)
    }

    // MARK: - Quel menu l'appui long ouvre

    func test_route_iPhone_usesTheCustomPeek_onEveryiOSVersion() {
        XCTAssertEqual(ConversationRowMenuRoute.resolve(supportsMultipleWindows: false, nativeMenuAvailable: true), .custom)
        XCTAssertEqual(ConversationRowMenuRoute.resolve(supportsMultipleWindows: false, nativeMenuAvailable: false), .custom)
    }

    func test_route_iPadOniOS26_keepsTheNativeMenu_andItsSystemDrag() {
        XCTAssertEqual(ConversationRowMenuRoute.resolve(supportsMultipleWindows: true, nativeMenuAvailable: true), .native)
        XCTAssertEqual(ConversationRowMenuRoute.resolve(supportsMultipleWindows: true, nativeMenuAvailable: false), .custom)
    }

    // MARK: - Se fermer d'un geste évident (#17258)

    func test_veilBand_leavesAVisibleVeilAboveTheCard_onAPhone() {
        let band = ConversationPeekLayout.veilBand(forHeight: 840)
        XCTAssertEqual(band, 84, accuracy: 0.001)
        XCTAssertGreaterThanOrEqual(band, 44)
    }

    func test_veilBand_staysTouchable_onAShortWindow_andBounded_onATallOne() {
        XCTAssertEqual(ConversationPeekLayout.veilBand(forHeight: 400), ConversationPeekLayout.minimumVeilBand)
        XCTAssertEqual(ConversationPeekLayout.veilBand(forHeight: 3_000), ConversationPeekLayout.maximumVeilBand)
        XCTAssertGreaterThanOrEqual(ConversationPeekLayout.minimumVeilBand, 44)
    }

    func test_pullDown_followsTheFinger_frameByFrame() {
        let half = ConversationPeekPullDown.morphDistance / 2
        XCTAssertEqual(ConversationPeekPullDown.progress(translation: half), 0.5, accuracy: 0.001)
        XCTAssertEqual(ConversationPeekPullDown.progress(translation: -40), 0)
        XCTAssertEqual(ConversationPeekPullDown.progress(translation: 10_000), 1)
    }

    func test_pullDown_staysCancellable_until75to90PercentOfItsCourse() {
        let ratio = ConversationPeekPullDown.dismissDistance / ConversationPeekPullDown.morphDistance
        XCTAssertGreaterThanOrEqual(ratio, 0.75)
        XCTAssertLessThanOrEqual(ratio, 0.90)
    }

    func test_pullDown_releasedBeyondTheThreshold_closesThePeek() {
        let beyond = ConversationPeekPullDown.dismissDistance + 10
        XCTAssertEqual(ConversationPeekPullDown.release(predictedEndTranslation: beyond, isLatched: false), .dismiss)
    }

    func test_pullDown_releasedShortOfTheThreshold_putsTheCardBack() {
        let short = ConversationPeekPullDown.dismissDistance - 10
        XCTAssertEqual(ConversationPeekPullDown.release(predictedEndTranslation: short, isLatched: false), .restore)
    }

    func test_pullDown_broughtBackUpBeforeRelease_isCancelled() {
        XCTAssertEqual(ConversationPeekPullDown.release(predictedEndTranslation: 20, isLatched: false), .restore)
    }

    func test_pullDown_aFlickDown_closesThroughItsProjection() {
        XCTAssertEqual(ConversationPeekPullDown.release(predictedEndTranslation: 320, isLatched: false), .dismiss)
    }

    func test_pullDown_onceTheChipIsLatched_releaseDropsIt() {
        XCTAssertEqual(ConversationPeekPullDown.release(predictedEndTranslation: 0, isLatched: true), .drop)
    }

    @MainActor
    func test_closeAction_isOfferedToVoiceOver_andToTheEscapeKey() throws {
        XCTAssertFalse(ConversationLongPressPeek<EmptyView, EmptyView>.closeLabel.isEmpty)
        let peek = try AppSourceGuard.stripComments(source("Meeshy/Features/Main/Views/ConversationLongPressPeek.swift"))
        XCTAssertTrue(peek.contains(".accessibilityAction(named: Text(Self.closeLabel))"), "VoiceOver : action Fermer")
        XCTAssertTrue(peek.contains(".dismissOnEscape"), "Échap et le geste d'échappement de VoiceOver ferment l'aperçu")
    }

    // MARK: - Les actions du menu se lisent comme actives (#17259)

    private static let accents = [
        "A5B4FC", "FBBF24", "F87171", "9CA3AF", "FFFFFF", "000000", "6366F1",
        "34D399", "E5E7EB", "#818CF8", "22D3EE", "F472B6", "not-a-hex"
    ]

    private func contrast(_ ink: String, isDark: Bool) -> Double {
        let backdrop = ConversationMenuInk.glassBackdropHex(isDark: isDark)
        guard let a = CanvasChromeScheme.relativeLuminance(hex: ink),
              let b = CanvasChromeScheme.relativeLuminance(hex: backdrop) else { return 0 }
        return CanvasChromeScheme.contrastRatio(a, b)
    }

    func test_activeInk_meetsAA_onTheGlass_inLightAndDark_forEveryAccent() {
        for isDark in [false, true] {
            for accent in Self.accents {
                let ink = ConversationMenuInk.hex(base: accent, isDark: isDark, isEnabled: true)
                XCTAssertGreaterThanOrEqual(contrast(ink, isDark: isDark), 4.5, "\(accent) isDark=\(isDark) → \(ink)")
            }
        }
    }

    func test_activeInk_keepsAnAccentThatAlreadyContrasts() {
        XCTAssertEqual(ConversationMenuInk.hex(base: "3730A3", isDark: false, isEnabled: true), "3730A3")
        XCTAssertEqual(ConversationMenuInk.hex(base: "#C7D2FE", isDark: true, isEnabled: true), "C7D2FE")
    }

    func test_activeInk_keepsTheConversationHue() {
        let ink = ConversationMenuInk.hex(base: "A5B4FC", isDark: false, isEnabled: true)
        let rgb = Array(ink).hexPairs.compactMap { Int(String($0), radix: 16) }
        XCTAssertEqual(rgb.count, 3)
        XCTAssertGreaterThan(rgb[2], rgb[0], "le bleu reste dominant : \(ink)")
    }

    func test_disabledInk_isDistinct_andReadsLessThanEveryActiveInk() {
        for isDark in [false, true] {
            for accent in Self.accents {
                let active = ConversationMenuInk.hex(base: accent, isDark: isDark, isEnabled: true)
                let disabled = ConversationMenuInk.hex(base: accent, isDark: isDark, isEnabled: false)
                XCTAssertNotEqual(active, disabled)
                XCTAssertLessThan(contrast(disabled, isDark: isDark), 4.5)
                XCTAssertGreaterThanOrEqual(contrast(disabled, isDark: isDark), 1.8)
            }
        }
    }

    // MARK: - Rien ne passe au-dessus de l'aperçu (#17260)

    func test_concealment_hidesTheFloatingChrome_andLetsNoTouchThrough_whileThePeekIsOpen() {
        XCTAssertEqual(LongPressPeekConcealment.opacity(peekIsOpen: true), 0)
        XCTAssertFalse(LongPressPeekConcealment.admitsTouches(peekIsOpen: true))
        XCTAssertEqual(LongPressPeekConcealment.opacity(peekIsOpen: false), 1)
        XCTAssertTrue(LongPressPeekConcealment.admitsTouches(peekIsOpen: false))
    }

    func test_playerBanner_yieldsToTheOpenPeek_andComesBackAfter() {
        XCTAssertFalse(PlayerBannerPlacement.hosts(routeIsDeep: false, reelsAreOpen: false, peekIsOpen: true))
        XCTAssertTrue(PlayerBannerPlacement.hosts(routeIsDeep: false, reelsAreOpen: false, peekIsOpen: false))
    }

    @MainActor
    func test_presence_followsThePeek() {
        let presence = LongPressPeekPresence()
        XCTAssertFalse(presence.isOpen)
        presence.update(isOpen: true)
        XCTAssertTrue(presence.isOpen)
        presence.update(isOpen: false)
        XCTAssertFalse(presence.isOpen)
    }

    @MainActor
    func test_everyFloatingSurface_isConcealedUnderThePeek() throws {
        let floating = try AppSourceGuard.stripComments(source("Meeshy/Features/Main/Views/RootFloatingChrome.swift"))
        let layers = try AppSourceGuard.stripComments(source("Meeshy/Features/Main/Views/RootLayers/RootViewLayers.swift"))
        XCTAssertTrue(floating.contains("ConcealedUnderLongPressPeek(presence: peekPresence)"), "les bulles flottantes passent sous l'aperçu")
        XCTAssertTrue(layers.contains("ConcealedUnderLongPressPeek(presence: peekPresence)"), "la pastille de synchronisation passe sous l'aperçu")
        XCTAssertTrue(layers.contains("peekIsOpen: peekPresence.isOpen"), "la bannière du joueur cède à l'aperçu")
    }

    private func source(_ relativePath: String) throws -> String {
        let url = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .appendingPathComponent(relativePath)
        return try AppSourceGuard.text(at: url)
    }
}

private extension Array where Element == Character {
    var hexPairs: [String] {
        stride(from: 0, to: count, by: 2).map { String(self[$0..<Swift.min($0 + 2, count)]) }
    }
}

/// #17316 — un appui qui a fait apparaître l'aperçu n'ouvre JAMAIS la
/// conversation ; un tap court l'ouvre sans aperçu ; depuis l'aperçu, seul un
/// geste explicite (la carte, « Ouvrir ») l'ouvre, et le voile ferme seulement.
final class ConversationRowPressLawTests: XCTestCase {

    private func pressHeld() -> (ConversationRowPress, ConversationRowPress.Effect) {
        var press = ConversationRowPress()
        _ = press.handle(.began)
        let effect = press.handle(.longPressRecognized)
        return (press, effect)
    }

    func test_longPress_showsThePeekOnly() {
        let (_, effect) = pressHeld()
        XCTAssertEqual(effect, .showPeek)
    }

    func test_releaseAfterThePeek_doesNothing() {
        var (press, _) = pressHeld()
        XCTAssertEqual(press.handle(.released), ConversationRowPress.Effect.none)
    }

    func test_tapFiredAtTheReleaseOfAPeekPress_neverOpensTheConversation() {
        var (press, _) = pressHeld()
        _ = press.handle(.released)
        XCTAssertEqual(press.handle(.tapped), ConversationRowPress.Effect.none)
    }

    func test_tapFiredBeforeTheReleaseIsReported_neverOpensEither() {
        var (press, _) = pressHeld()
        XCTAssertEqual(press.handle(.tapped), ConversationRowPress.Effect.none)
        XCTAssertEqual(press.handle(.released), ConversationRowPress.Effect.none)
    }

    func test_shortTap_opensTheConversationOnly() {
        var press = ConversationRowPress()
        XCTAssertEqual(press.handle(.began), ConversationRowPress.Effect.none)
        XCTAssertEqual(press.handle(.released), ConversationRowPress.Effect.none)
        XCTAssertEqual(press.handle(.tapped), .openConversation)
    }

    func test_nextPress_afterAPeek_opensAgainOnTap() {
        var (press, _) = pressHeld()
        _ = press.handle(.released)
        _ = press.handle(.tapped)
        _ = press.handle(.began)
        XCTAssertEqual(press.handle(.tapped), .openConversation)
    }

    func test_nextTap_opens_evenWhenThePeekPressNeverReportedATap() {
        var (press, _) = pressHeld()
        _ = press.handle(.released)
        _ = press.handle(.began)
        XCTAssertEqual(press.handle(.tapped), .openConversation)
    }

    func test_longPressRecognizedTwice_raisesThePeekOnce() {
        var (press, _) = pressHeld()
        XCTAssertEqual(press.handle(.longPressRecognized), ConversationRowPress.Effect.none)
    }

    func test_touchOnTheVeil_dismissesOnly() {
        XCTAssertEqual(ConversationPeekTouch.veil.effect, .dismiss)
    }

    func test_touchOnTheCard_dismissesAndOpens() {
        XCTAssertEqual(ConversationPeekTouch.card.effect, .dismissAndOpen)
    }

    func test_rowModifier_routesItsTapThroughTheLaw() throws {
        let rows = try AppSourceGuard.stripComments(source("Meeshy/Features/Main/Views/ConversationListView+Rows+Press.swift"))
        XCTAssertTrue(rows.contains("press.handle(.tapped)"), "le tap de la rangée passe par la loi de l'appui")
        XCTAssertTrue(rows.contains("press.handle(.longPressRecognized)"), "le déclencheur de l'aperçu passe par la loi de l'appui")
        XCTAssertTrue(rows.contains("press.handle(pressing ? .began : .released)"), "le début d'appui réarme la loi")
    }

    func test_peekOverlay_routesVeilAndCardTouchesThroughTheLaw() throws {
        let overlays = try AppSourceGuard.stripComments(source("Meeshy/Features/Main/Views/ConversationListView+Overlays.swift"))
        XCTAssertTrue(overlays.contains("handlePeekTouch(.veil"), "le voile passe par la loi des touchers de l'aperçu")
        XCTAssertTrue(overlays.contains("handlePeekTouch(.card"), "la carte passe par la loi des touchers de l'aperçu")
    }

    private func source(_ relativePath: String) throws -> String {
        let url = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent(relativePath)
        return try AppSourceGuard.text(at: url)
    }
}

/// #17316 — le voile de l'aperçu d'une conversation est LÉGER : la liste se
/// lit au travers. Un flou de quelques points posé sur la liste, un
/// assombrissement discret, aucune matière système. Le menu des messages le
/// rejoint (#25182) : on lit le fil derrière lui ; l'aperçu d'une pièce garde
/// le voile standard.
final class ConversationPeekVeilLawTests: XCTestCase {

    func test_conversationPeek_usesTheLightVeil() {
        XCTAssertEqual(ConversationPeekVeil.weight, .light)
    }

    func test_backdropBlur_isAFewPointsAtMost() {
        let radius = ConversationPeekVeil.backdropBlurRadius(peekIsOpen: true)
        XCTAssertGreaterThan(radius, 0)
        XCTAssertLessThanOrEqual(radius, 3)
    }

    func test_backdropBlur_isZero_whenThePeekIsClosed() {
        XCTAssertEqual(ConversationPeekVeil.backdropBlurRadius(peekIsOpen: false), 0)
    }

    func test_lightVeil_posesNoSystemMaterial() {
        XCTAssertNil(LongPressVeilLaw.matter(weight: .light, reduceTransparency: false))
        XCTAssertNil(LongPressVeilLaw.matter(weight: .light, reduceTransparency: true))
    }

    func test_lightVeil_dimsLightly_andLessThanTheStandardVeil() {
        let light = LongPressVeilLaw.dim(weight: .light, reduceTransparency: false)
        XCTAssertGreaterThan(light, 0)
        XCTAssertLessThanOrEqual(light, 0.15)
        XCTAssertLessThan(light, LongPressVeilLaw.dim(weight: .standard, reduceTransparency: false))
    }

    func test_lightVeil_underReduceTransparency_dimsMore_toKeepTheCardApart() {
        XCTAssertGreaterThan(
            LongPressVeilLaw.dim(weight: .light, reduceTransparency: true),
            LongPressVeilLaw.dim(weight: .light, reduceTransparency: false)
        )
    }

    func test_standardVeil_isUnchanged_forThePiecePreview() {
        XCTAssertEqual(LongPressVeilLaw.matter(weight: .standard, reduceTransparency: false), .translucent)
        XCTAssertEqual(LongPressVeilLaw.dim(weight: .standard, reduceTransparency: false), 0.30, accuracy: 0.0001)
        XCTAssertEqual(LongPressVeilLaw.backdropBlurRadius(weight: .standard), 0)
    }

    func test_theConversationPeek_andTheMessageMenu_poseTheLightVeil() throws {
        let overlays = try AppSourceGuard.stripComments(source("Meeshy/Features/Main/Views/ConversationListView+Overlays.swift"))
        let menu = try AppSourceGuard.stripComments(source("Meeshy/Features/Main/Components/MessageOverlayMenu.swift"))
        let piece = try AppSourceGuard.stripComments(source("Meeshy/Features/Main/Components/MessagePieceOverlay.swift"))
        XCTAssertTrue(overlays.contains("weight: ConversationPeekVeil.weight"))
        XCTAssertTrue(menu.contains("weight: MessageMenuVeil.weight"), "le menu des messages laisse lire le fil (#25182)")
        XCTAssertTrue(piece.contains("LongPressVeil(visibility: isVisible ? 1 : 0, onDismiss: dismiss)"), "l'aperçu d'une pièce garde le voile standard")
    }

    /// #25182 — retour porteur : « que le flou de fond soit moins prononcé pour
    /// pouvoir lire le texte du contenu arrière ». Même loi que l'aperçu d'une
    /// conversation : voile léger, flou de quelques points posé sur le fil.
    func test_messageMenu_usesTheLightVeil_andBlursTheThreadAFewPoints() {
        XCTAssertEqual(MessageMenuVeil.weight, .light)
        XCTAssertNil(LongPressVeilLaw.matter(weight: MessageMenuVeil.weight, reduceTransparency: false))
        let radius = MessageMenuVeil.backdropBlurRadius(menuIsOpen: true)
        XCTAssertGreaterThan(radius, 0)
        XCTAssertLessThanOrEqual(radius, 3)
        XCTAssertEqual(MessageMenuVeil.backdropBlurRadius(menuIsOpen: false), 0)
    }

    func test_thread_isBlurredUnderTheMessageMenu_belowTheMenuLayer() throws {
        let host = try AppSourceGuard.stripComments(source("Meeshy/Features/Main/Views/ConversationLayers/ConversationBodyPresentations.swift"))
        guard let blur = host.range(of: ".modifier(BlurredUnderMessageMenu(isOpen: overlayState.showOverlayMenu))"),
              let menu = host.range(of: ".overlay { menuLayer }") else {
            return XCTFail("Le fil n'est pas flouté sous le menu, ou le menu n'est plus monté en overlay.")
        }
        XCTAssertLessThan(blur.lowerBound, menu.lowerBound, "Le flou se pose AVANT l'overlay : le menu, lui, reste net.")
    }

    func test_conversationList_isBlurredUnderThePeek() throws {
        let list = try AppSourceGuard.stripComments(source("Meeshy/Features/Main/Views/ConversationListView.swift"))
        XCTAssertTrue(list.contains("BlurredUnderLongPressPeek(presence: .shared)"))
    }

    private func source(_ relativePath: String) throws -> String {
        let url = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent(relativePath)
        return try AppSourceGuard.text(at: url)
    }
}
