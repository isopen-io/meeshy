import XCTest
@testable import Meeshy

/// **Le panneau d'ajout se tire au doigt entre trois hauteurs** (#22694,
/// écran P) : compacte = la hauteur du clavier, moyenne, grande ; le doigt
/// porte le panneau, le relâcher choisit une détente, et le bas de la course
/// le referme.
final class ComposerPanelDetentsTests: XCTestCase {

    /// iPhone 17 Pro en portrait : fenêtre 874, marges 62 / 34, clavier 336.
    private func phone(compact: CGFloat = 336) -> ComposerPanelDetents {
        ComposerPanelDetents(compact: compact, windowHeight: 874, safeAreaTop: 62, safeAreaBottom: 34)
    }

    // MARK: - Les trois hauteurs

    func test_heights_compactIsTheKeyboard_largeLeavesTheComposerVisible_mediumSitsBetween() {
        let detents = phone()
        XCTAssertEqual(detents.height(.compact), 336)
        XCTAssertEqual(detents.height(.large), 874 - 62 - 34 - ComposerPanelHeightLaw.composerChromeReserve)
        XCTAssertEqual(detents.height(.medium), ((336 + detents.height(.large)) / 2).rounded())
        XCTAssertEqual(detents.offered, [.compact, .medium, .large])
    }

    /// Paysage : la place manque, la grande hauteur ne dépasse pas la compacte
    /// d'assez pour qu'une détente se lise — une seule reste offerte.
    func test_offered_onAShortWindow_collapsesToCompactOnly() {
        let landscape = ComposerPanelDetents(compact: 200, windowHeight: 402, safeAreaTop: 0, safeAreaBottom: 21)
        XCTAssertEqual(landscape.offered, [.compact])
        XCTAssertEqual(landscape.height(.large), 200, "une détente absente rend la compacte")
        XCTAssertEqual(landscape.height(.medium), 200)
    }

    func test_large_neverFallsBelowCompact() {
        let tiny = ComposerPanelDetents(compact: 300, windowHeight: 400, safeAreaTop: 20, safeAreaBottom: 20)
        XCTAssertEqual(tiny.height(.large), 300)
    }

    // MARK: - Le relâcher choisit une détente

    func test_settle_dragUpPastTheMiddle_landsOnTheNearestDetent() {
        let detents = phone()
        let toMedium = detents.height(.medium) - detents.height(.compact)
        XCTAssertEqual(detents.settle(from: .compact, translation: -toMedium, predicted: -toMedium), .detent(.medium))
        let toLarge = detents.height(.large) - detents.height(.compact)
        XCTAssertEqual(detents.settle(from: .compact, translation: -toLarge, predicted: -toLarge), .detent(.large))
    }

    func test_settle_shortDrag_returnsToItsDetent() {
        XCTAssertEqual(phone().settle(from: .medium, translation: -20, predicted: -30), .detent(.medium))
        XCTAssertEqual(phone().settle(from: .medium, translation: 20, predicted: 30), .detent(.medium))
    }

    /// Le flick court aboutit : la vélocité projetée fait franchir une
    /// détente dans le sens du doigt, jamais à contresens.
    func test_settle_flickUp_stepsOneDetentUp() {
        XCTAssertEqual(phone().settle(from: .compact, translation: -12, predicted: -100), .detent(.medium))
        XCTAssertEqual(phone().settle(from: .medium, translation: -12, predicted: -100), .detent(.large))
        XCTAssertEqual(phone().settle(from: .large, translation: -12, predicted: -100), .detent(.large))
    }

    func test_settle_flickDown_stepsOneDetentDown_andClosesFromCompact() {
        XCTAssertEqual(phone().settle(from: .large, translation: 12, predicted: 100), .detent(.medium))
        XCTAssertEqual(phone().settle(from: .medium, translation: 12, predicted: 100), .detent(.compact))
        XCTAssertEqual(phone().settle(from: .compact, translation: 12, predicted: 100), .close)
    }

    func test_settle_dragDownBelowCompact_closes() {
        XCTAssertEqual(phone().settle(from: .compact, translation: 44, predicted: 44), .close)
        XCTAssertEqual(phone().settle(from: .compact, translation: 30, predicted: 40), .detent(.compact))
    }

    func test_settle_velocityAgainstTheFinger_isIgnored() {
        XCTAssertEqual(phone().settle(from: .medium, translation: 10, predicted: -200), .detent(.medium))
        XCTAssertEqual(phone().settle(from: .medium, translation: -10, predicted: 200), .detent(.medium))
    }

    /// Une grande course vers le bas depuis la grande hauteur se pose où le
    /// doigt l'emmène — jamais une fermeture par-dessus deux détentes.
    func test_settle_longDragDownFromLarge_landsOnCompact_notClosed() {
        let detents = phone()
        let toCompact = detents.height(.large) - detents.height(.compact)
        XCTAssertEqual(detents.settle(from: .large, translation: toCompact, predicted: toCompact), .detent(.compact))
    }

    /// Le relâcher RÉEL d'un lancé : la projection dépasse de loin la course
    /// du doigt. Depuis la grande hauteur, il franchit UNE détente — la
    /// fermeture n'est permise qu'à partir de la compacte.
    func test_settle_flickDownFromLarge_withReleaseVelocity_landsOnMedium_neverCloses() {
        XCTAssertEqual(phone().settle(from: .large, translation: 150, predicted: 700), .detent(.medium))
    }

    func test_settle_flickUpFromCompact_withReleaseVelocity_landsOnMedium_notLarge() {
        XCTAssertEqual(phone().settle(from: .compact, translation: -30, predicted: -700), .detent(.medium))
    }

    func test_settle_hardFlickDownFromMedium_landsOnCompact_notClosed() {
        XCTAssertEqual(phone().settle(from: .medium, translation: 400, predicted: 900), .detent(.compact))
    }

    func test_settle_flickDownFromCompact_withReleaseVelocity_closes() {
        XCTAssertEqual(phone().settle(from: .compact, translation: 30, predicted: 600), .close)
    }

    func test_settle_onACollapsedWindow_staysCompactOrCloses() {
        let landscape = ComposerPanelDetents(compact: 200, windowHeight: 402, safeAreaTop: 0, safeAreaBottom: 21)
        XCTAssertEqual(landscape.settle(from: .compact, translation: -80, predicted: -200), .detent(.compact))
        XCTAssertEqual(landscape.settle(from: .compact, translation: 60, predicted: 60), .close)
    }

    // MARK: - La grande hauteur laisse la barre MESURÉE visible

    /// Trois pièces jointes, une réponse citée ou un Dynamic Type AX5
    /// grandissent la barre : la grande hauteur recule d'autant, le haut du
    /// verre ne passe pas sous l'en-tête de la conversation.
    func test_large_withATallerComposer_recedesByTheMeasuredChrome() {
        let plain = phone()
        let tall = ComposerPanelDetents(compact: 336, windowHeight: 874, safeAreaTop: 62, safeAreaBottom: 34,
                                        chromeReserve: ComposerPanelHeightLaw.chromeReserve(measuredChrome: 200))
        XCTAssertEqual(tall.height(.large), 874 - 62 - 34 - 200 - ComposerPanelHeightLaw.hostHeaderAllowance)
        XCTAssertLessThan(tall.height(.large), plain.height(.large))
    }

    func test_chromeReserve_neverFallsBelowTheFixedReserve() {
        XCTAssertEqual(ComposerPanelHeightLaw.chromeReserve(measuredChrome: 0), ComposerPanelHeightLaw.composerChromeReserve)
        XCTAssertEqual(ComposerPanelHeightLaw.chromeReserve(measuredChrome: 300), 300 + ComposerPanelHeightLaw.hostHeaderAllowance)
    }

    // MARK: - Panneau → clavier sans saut

    func test_keyboardHandoff_fromCompact_givesTheKeyboardAtOnce() {
        XCTAssertEqual(ComposerPanelKeyboardHandoff.foldDelay(from: .compact, riseMilliseconds: 360), 0)
    }

    func test_keyboardHandoff_fromMediumOrLarge_foldsToCompactFirst_forTheSpringDuration() {
        XCTAssertEqual(ComposerPanelKeyboardHandoff.foldDelay(from: .medium, riseMilliseconds: 360), 0.36, accuracy: 0.0001)
        XCTAssertEqual(ComposerPanelKeyboardHandoff.foldDelay(from: .large, riseMilliseconds: 360), 0.36, accuracy: 0.0001)
        XCTAssertEqual(ComposerPanelKeyboardHandoff.foldDelay(from: .large, riseMilliseconds: 0), 0, "Réduire les animations : aucun délai")
    }

    // MARK: - VoiceOver : monter et descendre d'une détente

    func test_step_movesOneOfferedDetent() {
        XCTAssertEqual(phone().step(from: .compact, up: true), .medium)
        XCTAssertEqual(phone().step(from: .large, up: true), .large)
        XCTAssertEqual(phone().step(from: .medium, up: false), .compact)
        XCTAssertEqual(phone().step(from: .compact, up: false), .compact)
    }

    // MARK: - Le doigt porte le panneau

    private func dragged(_ translation: CGFloat) -> ComposerPanelHandleTrack {
        var track = ComposerPanelHandleTrack()
        track.drag(translation)
        return track
    }

    func test_height_followsTheFinger_betweenTheFloorAndTheLargeDetent() {
        let detents = phone()
        XCTAssertEqual(dragged(-60).height(from: .compact, in: detents), 396, "vers le haut, 1 pour 1")
        XCTAssertEqual(dragged(-2000).height(from: .compact, in: detents), detents.height(.large), "jamais au-delà de la grande")
        XCTAssertEqual(dragged(50).height(from: .medium, in: detents), detents.height(.medium) - 50)
        XCTAssertEqual(dragged(2000).height(from: .compact, in: detents), ComposerPanelHandleLaw.minimumHeight,
                       "une rangée reste visible sous le doigt")
        XCTAssertEqual(ComposerPanelHandleTrack().height(from: .large, in: detents), detents.height(.large))
    }

    func test_release_returnsTheTrackToZero_andDecidesByTheDetents() {
        var track = dragged(-200)
        XCTAssertEqual(track.release(from: .compact, translation: -200, predicted: -220, in: phone()), .detent(.large))
        XCTAssertEqual(track, ComposerPanelHandleTrack())
    }

    // MARK: - Le (+) ouvre à mi-hauteur, la poignée monte toute la zone à 90 % (#23181)

    private func bar(window: CGFloat = 874, top: CGFloat = 62, bottom: CGFloat = 34, chrome: CGFloat = 60,
                     keyboard: CGFloat = 336, gallery: Bool = false, header: CGFloat? = nil) -> ComposerPanelDetents {
        ComposerPanelDetents.forComposer(lastKeyboardHeight: keyboard, contentFloor: 324, windowHeight: window,
                                         safeAreaTop: top, safeAreaBottom: bottom, measuredChrome: chrome,
                                         offersGallery: gallery,
                                         hostZone: header.map { ComposerPanelHostReach.zoneHeight(windowHeight: window, barBottomInset: 4, headerBottom: $0) })
    }

    func test_forComposer_compactStaysTheKeyboard_forTheHandBackToTyping() {
        XCTAssertEqual(bar().height(.compact), 336)
    }

    func test_forComposer_medium_isHalfTheViewport() {
        XCTAssertEqual(bar().height(.medium), 437)
    }

    func test_forComposer_plusOpensAtMidHeight() {
        XCTAssertEqual(bar().opening, .medium)
    }

    func test_forComposer_large_bringsTheWholeZoneTo90PercentOfTheViewport() {
        let detents = bar(chrome: 60)
        XCTAssertEqual(detents.height(.large) + 60, (874 * ComposerPanelDetents.largeZoneRatio).rounded(.down))
    }

    func test_forComposer_large_neverPushesTheBarUnderTheTopSafeArea() {
        let detents = bar(top: 140, chrome: 100)
        XCTAssertEqual(detents.height(.large), 874 - 140 - 100)
    }

    func test_forComposer_shortWindow_opensAtTheOnlyDetent() {
        let landscape = bar(window: 400, top: 0, bottom: 21, chrome: 60, keyboard: 200)
        XCTAssertEqual(landscape.opening, landscape.offered.contains(.medium) ? .medium : .compact)
        XCTAssertGreaterThanOrEqual(landscape.height(landscape.opening), landscape.height(.compact))
    }

    // MARK: - Au plus haut, continuer de glisser mène à toute la galerie (G3, G4, #24358)

    func test_gallery_offeredAboveTheLargeDetent_onlyWhenTheBarServesTheGallery() {
        XCTAssertEqual(bar(gallery: true).offered, [.compact, .medium, .large, .gallery])
        XCTAssertFalse(bar(gallery: false).offered.contains(.gallery), "un hôte sans galerie garde trois hauteurs")
        XCTAssertFalse(phone().offered.contains(.gallery))
    }

    func test_gallery_takesTheWholeWindowUnderTheTopSafeArea() {
        XCTAssertEqual(bar(gallery: true).height(.gallery), 874 - 62)
    }

    func test_gallery_shortWindow_isNotOffered() {
        let landscape = bar(window: 400, top: 0, bottom: 21, chrome: 60, keyboard: 200, gallery: true)
        XCTAssertFalse(landscape.offered.contains(.gallery))
    }

    func test_height_pastTheLargeDetent_keepsFollowingTheFinger_untilTheZoneFillsTheWindow() {
        let detents = bar(gallery: true)
        let large = detents.height(.large)
        XCTAssertEqual(dragged(-10).height(from: .large, in: detents), large + 10, "G3 : continu, 1 pour 1")
        XCTAssertEqual(dragged(-2000).height(from: .large, in: detents), 874 - 62 - 60,
                       "la barre reste à l'écran tant que le doigt la porte")
        XCTAssertEqual(ComposerPanelHandleTrack().height(from: .gallery, in: detents), detents.height(.gallery))
    }

    func test_settle_continuingUpFromTheLargeDetent_landsOnTheWholeGallery() {
        XCTAssertEqual(bar(gallery: true).settle(from: .large, translation: -26, predicted: -90), .detent(.gallery))
    }

    func test_settle_aSmallNudgeAtTheTop_staysLarge() {
        XCTAssertEqual(bar(gallery: true).settle(from: .large, translation: -6, predicted: -8), .detent(.large))
    }

    func test_settle_downFromTheWholeGallery_bringsThePanelBackUnderTheField() {
        let detents = bar(gallery: true)
        XCTAssertEqual(detents.settle(from: .gallery, translation: 120, predicted: 140), .detent(.large), "G4")
        XCTAssertEqual(detents.settle(from: .gallery, translation: 400, predicted: 900), .detent(.medium),
                       "un lancé ne franchit qu'une détente de plus que sous le doigt")
    }

    func test_step_voiceOverReachesTheGalleryAndComesBack() {
        let detents = bar(gallery: true)
        XCTAssertEqual(detents.step(from: .large, up: true), .gallery)
        XCTAssertEqual(detents.step(from: .gallery, up: false), .large)
    }

    // MARK: - La poignée monte la zone jusqu'à l'en-tête, puis le recouvre (#24592)

    func test_forComposer_large_withAHostHeader_bringsTheZoneUpToTheHeaderBottom() {
        let detents = bar(chrome: 60, header: 128)
        XCTAssertEqual(detents.height(.large) + 60, 874 - 4 - 128, "le haut de la barre touche le bas de l'en-tête, pas 90 % de l'écran")
    }

    func test_forComposer_large_withAHostHeader_neverPushesTheBarUnderTheTopSafeArea() {
        XCTAssertEqual(bar(top: 62, chrome: 60, header: 20).height(.large), 874 - 62 - 60)
    }

    func test_forComposer_large_withATallHostHeader_neverFallsBelowCompact() {
        XCTAssertGreaterThanOrEqual(bar(header: 700).height(.large), bar(header: 700).height(.compact))
    }

    func test_zoneHeight_isTheRoomBetweenTheBarBottomAndTheHeaderBottom() {
        XCTAssertEqual(ComposerPanelHostReach.zoneHeight(windowHeight: 874, barBottomInset: 4, headerBottom: 128), 742)
        XCTAssertEqual(ComposerPanelHostReach.zoneHeight(windowHeight: 100, barBottomInset: 4, headerBottom: 200), 0)
    }

    func test_headerYield_theHeaderStaysWhole_upToTheLargeDetent() {
        let detents = bar(gallery: true, header: 128)
        XCTAssertEqual(ComposerPanelHostReach.headerYield(height: detents.height(.medium), in: detents), 0)
        XCTAssertEqual(ComposerPanelHostReach.headerYield(height: detents.height(.large), in: detents), 0)
    }

    func test_headerYield_pastTheLargeDetent_followsTheFinger_untilTheTopOfTheWindow() {
        let detents = bar(gallery: true, header: 128)
        let large = detents.height(.large)
        let top = detents.reach(from: .large)
        XCTAssertEqual(ComposerPanelHostReach.headerYield(height: (large + top) / 2, in: detents), 0.5, accuracy: 0.001,
                       "l'en-tête s'efface progressivement sous le doigt")
        XCTAssertEqual(ComposerPanelHostReach.headerYield(height: top, in: detents), 1)
        XCTAssertEqual(ComposerPanelHostReach.headerYield(height: detents.height(.gallery), in: detents), 1)
    }

    func test_headerYield_withoutTheWholeGallery_theHeaderNeverYields() {
        let detents = bar(gallery: false, header: 128)
        XCTAssertEqual(ComposerPanelHostReach.headerYield(height: 2000, in: detents), 0)
    }

    func test_headerYield_settled_onlyTheWholeGalleryHidesTheHeader() {
        XCTAssertEqual(ComposerPanelHostReach.headerYield(settled: .gallery), 1)
        for detent in [ComposerPanelDetent.compact, .medium, .large] {
            XCTAssertEqual(ComposerPanelHostReach.headerYield(settled: detent), 0, "\(detent) rend l'en-tête")
        }
    }

    func test_span_anOpenPanelTakesTheWholeViewportWidth() {
        XCTAssertEqual(ComposerPanelSpan.horizontalInset(panelOpen: true, resting: 8), 0)
        XCTAssertEqual(ComposerPanelSpan.horizontalInset(panelOpen: false, resting: 8), 8, "fermée, la barre garde ses marges")
    }
}
