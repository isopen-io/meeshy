import XCTest
import MeeshyUI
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

    // MARK: - Là où le doigt s'arrête, le panneau reste (#26142)

    private func released(_ translation: CGFloat, from detent: ComposerPanelDetent,
                          in detents: ComposerPanelDetents) -> (height: CGFloat, band: ComposerPanelDetent)? {
        var track = ComposerPanelHandleTrack()
        guard let band = track.release(from: detent, translation: translation, in: detents) else { return nil }
        XCTAssertFalse(track.isDragging)
        return (track.height(from: band, in: detents), band)
    }

    func test_release_keepsTheExactHeightOfTheFinger_everywhere() throws {
        let detents = bar(gallery: true)
        for moved in stride(from: CGFloat(-370), through: 250, by: 13) {
            let rest = try XCTUnwrap(released(moved, from: .medium, in: detents))
            XCTAssertEqual(rest.height, detents.height(.medium) - moved, "aucun palier, aucun élan")
        }
    }

    func test_release_pastTheTop_fillsTheWindow() throws {
        let rest = try XCTUnwrap(released(-2000, from: .medium, in: bar(gallery: true)))
        XCTAssertEqual(rest.height, 874 - 62)
        XCTAssertEqual(rest.band, .whole)
    }

    func test_release_underHalfTheCompactHeight_closes() {
        let detents = phone()
        XCTAssertNil(released(336 - 160, from: .compact, in: detents))
        XCTAssertNotNil(released(336 - 170, from: .compact, in: detents))
        XCTAssertNil(released(2000, from: .large, in: detents))
    }

    func test_release_onAShortWindow_keepsTheOnlyHeightAsItsCeiling() throws {
        let landscape = ComposerPanelDetents(compact: 200, windowHeight: 402, safeAreaTop: 0, safeAreaBottom: 21)
        XCTAssertEqual(try XCTUnwrap(released(-80, from: .compact, in: landscape)).height, landscape.ceiling)
        XCTAssertNil(released(120, from: .compact, in: landscape))
    }

    func test_band_isTheHighestDetentReached() {
        let detents = bar(gallery: true)
        XCTAssertEqual(detents.band(at: 200), .compact)
        XCTAssertEqual(detents.band(at: 400), .compact)
        XCTAssertEqual(detents.band(at: 437), .medium)
        XCTAssertEqual(detents.band(at: detents.height(.large) + 20), .large)
        XCTAssertEqual(detents.band(at: 874 - 62), .whole)
    }

    func test_track_aSecondDrag_startsFromWhereTheFingerLeftIt() throws {
        let detents = bar(gallery: true)
        var track = ComposerPanelHandleTrack()
        let band = try XCTUnwrap(track.release(from: .medium, translation: -53, in: detents))
        track.drag(-10)
        XCTAssertEqual(track.height(from: band, in: detents), 437 + 63)
        track.interrupt()
        XCTAssertEqual(track.height(from: band, in: detents), 437 + 53, "le système reprend le doigt : la hauteur d'avant le geste")
    }

    func test_track_aHeightPosedWithoutAFinger_replacesTheFingers() throws {
        let detents = bar(gallery: true)
        var track = ComposerPanelHandleTrack()
        _ = track.release(from: .medium, translation: -53, in: detents)
        XCTAssertEqual(track.height(from: .large, in: detents), detents.height(.large))
        track.forget()
        XCTAssertEqual(track.height(from: .medium, in: detents), 437)
    }

    func test_barYield_theBarIsPushedOut_pointForPoint_neverOverlapped() {
        let detents = bar(chrome: 60, gallery: true)
        let top = detents.height(.whole)
        XCTAssertEqual(detents.barYield(height: top - 60), 0)
        XCTAssertEqual(detents.barYield(height: top - 30), 0.5, accuracy: 0.001)
        XCTAssertEqual(detents.barYield(height: top), 1)
        for height in stride(from: CGFloat(300), through: top, by: 7) {
            XCTAssertLessThanOrEqual(detents.zone(at: height), top + 0.001)
        }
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
        XCTAssertEqual(ComposerPanelKeyboardHandoff.foldDelay(folded: true, riseMilliseconds: 360), 0)
    }

    func test_keyboardHandoff_fromMediumOrLarge_foldsToCompactFirst_forTheSpringDuration() {
        XCTAssertEqual(ComposerPanelKeyboardHandoff.foldDelay(folded: false, riseMilliseconds: 360), 0.36, accuracy: 0.0001)
        XCTAssertEqual(ComposerPanelKeyboardHandoff.foldDelay(folded: false, riseMilliseconds: 0), 0, "Réduire les animations : aucun délai")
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
        XCTAssertEqual(dragged(2000).height(from: .compact, in: detents), ComposerPanelHandleLaw.closeThreshold,
                       "la poignée reste sous le doigt")
        XCTAssertEqual(ComposerPanelHandleTrack().height(from: .large, in: detents), detents.height(.large))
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

    func test_search_isClosedWhereThePlusOpens_andOpenOnceThePanelHasGrown() {
        let detents = bar(gallery: true)
        let reveal = { (height: CGFloat) in
            MeeshyAddPanelRule.searchReveal(panelHeight: height, restingHeight: detents.openingHeight, bandHeight: 130,
                                            searchHeight: 54, hasText: false)
        }
        XCTAssertEqual(reveal(detents.height(detents.opening)), 0)
        XCTAssertEqual(reveal(detents.height(.compact)), 0)
        XCTAssertEqual(reveal(detents.height(.large)), 1)
        XCTAssertEqual(reveal(detents.height(.whole)), 1)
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
        XCTAssertEqual(bar(gallery: true).offered, [.compact, .medium, .large, .whole])
        XCTAssertFalse(bar(gallery: false).offered.contains(.whole), "un hôte sans galerie garde trois hauteurs")
        XCTAssertFalse(phone().offered.contains(.whole))
    }

    func test_gallery_takesTheWholeWindowUnderTheTopSafeArea() {
        XCTAssertEqual(bar(gallery: true).height(.whole), 874 - 62)
    }

    func test_gallery_shortWindow_isNotOffered() {
        let landscape = bar(window: 400, top: 0, bottom: 21, chrome: 60, keyboard: 200, gallery: true)
        XCTAssertFalse(landscape.offered.contains(.whole))
    }

    func test_height_pastTheLargeDetent_keepsFollowingTheFinger_untilTheZoneFillsTheWindow() {
        let detents = bar(gallery: true)
        let large = detents.height(.large)
        XCTAssertEqual(dragged(-10).height(from: .large, in: detents), large + 10, "G3 : continu, 1 pour 1")
        XCTAssertEqual(dragged(-2000).height(from: .large, in: detents), 874 - 62, "le doigt va jusqu'au haut de la fenêtre")
        XCTAssertEqual(ComposerPanelHandleTrack().height(from: .whole, in: detents), detents.height(.whole))
    }

    func test_step_voiceOverReachesTheGalleryAndComesBack() {
        let detents = bar(gallery: true)
        XCTAssertEqual(detents.step(from: .large, up: true), .whole)
        XCTAssertEqual(detents.step(from: .whole, up: false), .large)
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
        let top = detents.barReachesTop
        XCTAssertEqual(ComposerPanelHostReach.headerYield(height: (large + top) / 2, in: detents), 0.5, accuracy: 0.001,
                       "l'en-tête s'efface progressivement sous le doigt")
        XCTAssertEqual(ComposerPanelHostReach.headerYield(height: top, in: detents), 1)
        XCTAssertEqual(ComposerPanelHostReach.headerYield(height: detents.height(.whole), in: detents), 1)
    }

    func test_headerYield_withoutTheWholeGallery_theHeaderNeverYields() {
        let detents = bar(gallery: false, header: 128)
        XCTAssertEqual(ComposerPanelHostReach.headerYield(height: 2000, in: detents), 0)
    }

    func test_span_anOpenPanelTakesTheWholeViewportWidth() {
        XCTAssertEqual(ComposerPanelSpan.horizontalInset(panelOpen: true, resting: 8), 0)
        XCTAssertEqual(ComposerPanelSpan.horizontalInset(panelOpen: false, resting: 8), 8, "fermée, la barre garde ses marges")
    }
}
