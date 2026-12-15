import XCTest
import Combine
import MeeshySDK
import MeeshyUI
@testable import Meeshy

/// Quel chrome la carte montre (#24074) : à chaque instant seulement ce qui sert. Le titre, la sortie et les bannières
/// restent ; le reste s'estompe à sa place pendant le geste ; une fiche retire ce qu'elle rend inutile.
@MainActor
final class UnifiedMapChromeTests: XCTestCase {

    private func presence(_ part: UnifiedMapChromePart, _ situation: UnifiedMapSituation,
                          moving: Bool = false) -> UnifiedMapChromePresence {
        UnifiedMapChrome.presence(of: part, in: situation, isMoving: moving)
    }

    // MARK: - La situation

    func test_situation_personCardWins_thenZone_thenSelfCard_thenRest() {
        XCTAssertEqual(UnifiedMapSituation.resolve(showsCards: true, showsSelfCard: true, zoneIsOpen: true), .personCard)
        XCTAssertEqual(UnifiedMapSituation.resolve(showsCards: false, showsSelfCard: true, zoneIsOpen: true), .zone)
        XCTAssertEqual(UnifiedMapSituation.resolve(showsCards: false, showsSelfCard: true, zoneIsOpen: false), .selfCard)
        XCTAssertEqual(UnifiedMapSituation.resolve(showsCards: false, showsSelfCard: false, zoneIsOpen: false), .rest)
        XCTAssertEqual(UnifiedMapSituation.resolve(showsCards: true, showsSelfCard: false, zoneIsOpen: false, isSearching: true),
                       .search)
    }

    // MARK: - Ce qui reste toujours

    func test_titleCloseAndNotices_areShownInEverySituation_movingOrNot() {
        for situation in UnifiedMapSituation.allCases {
            for part in [UnifiedMapChromePart.placeTitle, .closeButton, .notices] {
                XCTAssertEqual(presence(part, situation), .shown, "\(part) · \(situation)")
                XCTAssertEqual(presence(part, situation, moving: true), .shown, "\(part) · \(situation) · geste")
            }
        }
    }

    // MARK: - Le repos et le geste

    func test_rest_showsEverything() {
        for part in UnifiedMapChromePart.allCases {
            XCTAssertEqual(presence(part, .rest), .shown, "\(part)")
        }
    }

    func test_moving_fadesTheSecondaryChrome_withoutRemovingIt() {
        let secondary = Set(UnifiedMapChromePart.allCases).subtracting(UnifiedMapChrome.alwaysShown)

        for part in secondary {
            XCTAssertEqual(presence(part, .rest, moving: true), .faded, "\(part)")
        }
    }

    func test_faded_keepsItsPlace_butNeitherTouchNorVoice() {
        XCTAssertTrue(UnifiedMapChromePresence.faded.isMounted, "rien ne se remet en page pendant le geste")
        XCTAssertEqual(UnifiedMapChromePresence.faded.opacity, 0)
        XCTAssertFalse(UnifiedMapChromePresence.faded.takesTouches)
        XCTAssertFalse(UnifiedMapChromePresence.absent.isMounted)
        XCTAssertTrue(UnifiedMapChromePresence.shown.takesTouches)
    }

    func test_moving_neverBringsBackWhatASituationRemoved() {
        XCTAssertEqual(presence(.kindChips, .personCard, moving: true), .absent)
        XCTAssertEqual(presence(.viewersCapsule, .selfCard, moving: true), .absent)
    }

    // MARK: - Ce qu'une fiche retire

    func test_personCard_keepsTheRail_removesTheChipsAndTheModeButton() {
        XCTAssertEqual(UnifiedMapChrome.absent(in: .personCard), [.kindChips, .modeButton, .selfHandle])
        XCTAssertEqual(presence(.rail, .personCard), .shown, "toucher une autre personne, ou moi, change de fiche (#24115)")
        XCTAssertEqual(presence(.viewersCapsule, .personCard), .shown, "la transparence reste dite")
        XCTAssertEqual(presence(.locateButton, .personCard), .shown)
        XCTAssertEqual(presence(.styleButton, .personCard), .shown)
    }

    func test_selfCard_removesWhoSeesMe_thatItAlreadySays() {
        XCTAssertEqual(UnifiedMapChrome.absent(in: .selfCard), [.viewersCapsule, .selfHandle])
        XCTAssertEqual(presence(.rail, .selfCard), .shown)
        XCTAssertEqual(presence(.kindChips, .selfCard), .shown)
    }

    func test_zone_removesTheRailAndTheModeButton() {
        XCTAssertEqual(UnifiedMapChrome.absent(in: .zone), [.rail, .modeButton, .selfHandle])
        XCTAssertEqual(presence(.kindChips, .zone), .shown, "les puces filtrent l'intitulé de la zone")
    }

    func test_search_keepsOnlyWhatIsAlwaysShown() {
        for part in UnifiedMapChromePart.allCases {
            let expected: UnifiedMapChromePresence = UnifiedMapChrome.alwaysShown.contains(part) ? .shown : .absent
            XCTAssertEqual(presence(part, .search), expected, "\(part)")
        }
    }

    func test_fade_leavesFasterThanItReturns() {
        XCTAssertEqual(UnifiedMapChrome.fade(to: .faded), UnifiedMapChrome.fadeOut)
        XCTAssertEqual(UnifiedMapChrome.fade(to: .shown), UnifiedMapChrome.fadeIn)
        XCTAssertLessThan(UnifiedMapChrome.fadeOut, UnifiedMapChrome.fadeIn)
    }

    // MARK: - Le geste de la carte

    func test_canvasMotion_countsAGestureThatWorks_notOneThatWaits() {
        XCTAssertTrue(UnifiedMapCanvasMotion.isActive(.began))
        XCTAssertTrue(UnifiedMapCanvasMotion.isActive(.changed))
        XCTAssertTrue(UnifiedMapCanvasMotion.isActive(.ended))
        XCTAssertFalse(UnifiedMapCanvasMotion.isActive(.possible))
        XCTAssertFalse(UnifiedMapCanvasMotion.isActive(.failed))
        XCTAssertFalse(UnifiedMapCanvasMotion.isActive(.cancelled))
    }

    func test_motionHolder_publishesOnlyAChange() {
        let holder = UnifiedMapMotionHolder()
        var published = 0
        let watching = holder.$isMoving.dropFirst().sink { _ in published += 1 }

        holder.publish(true)
        holder.publish(true)
        holder.publish(false)

        XCTAssertEqual(published, 2)
        watching.cancel()
    }

    // MARK: - La densité : le dessin rapetisse, la cible reste

    func test_density_drawsSmaller_andKeepsThe44PointTarget() {
        XCTAssertEqual(UnifiedMapSizing.chromeButton.diameter, 36)
        XCTAssertEqual(UnifiedMapSizing.chromeButton.targetSide, 44)
        XCTAssertEqual(UnifiedMapSizing.actionDisc.diameter, 36)
        XCTAssertGreaterThanOrEqual(UnifiedMapSizing.actionMinHeight, UnifiedMapSizing.target)
        XCTAssertEqual(UnifiedMapSizing.target, 44)
        XCTAssertEqual(UnifiedMapSizing.cardAvatar, 40)
        XCTAssertEqual(UnifiedMapSizing.personRow, .compact)
    }

    func test_mapSurfaces_noLongerDrawA44PointDisc() throws {
        for file in ["UnifiedMapScreen", "UnifiedMapFloatingButtons", "UnifiedMapSelfCard", "UnifiedMapZoneSheet",
                     "UnifiedMapPersonCard"] {
            let code = AppSourceGuard.stripComments(try source("Meeshy/Features/UnifiedMap/\(file).swift"))
            XCTAssertFalse(code.contains("size: .s44"), "\(file) dessine encore un disque de 44 pt")
            XCTAssertFalse(code.contains("MeeshyLabeledAction("), "\(file) porte encore l'action de 56 à 64 pt")
        }
    }

    // MARK: - Rien de répété

    func test_selfHandle_saysNothingWhenTheCapsuleAlreadySaysWhoSeesMe() {
        let shared = selfModel(viewers: 2)
        let alone = selfModel(viewers: 0)
        let french = Locale(identifier: "fr")

        XCTAssertNil(UnifiedMapSelfCopy.handleStatus(shared, given: .located, locale: french))
        XCTAssertEqual(UnifiedMapSelfCopy.handleStatus(alone, given: .located, locale: french)?.systemImage, "eye.slash")
        XCTAssertNotNil(UnifiedMapSelfCopy.handleStatus(shared, given: .refused, locale: french), "un accès refusé se dit toujours")
    }

    func test_selfHeadline_isAnEyeAndACount_thePrecisionIsNotRepeated_voiceOverKeepsThePhrase() {
        let french = Locale(identifier: "fr")
        let headline = UnifiedMapSelfCopy.headline(selfModel(viewers: 3), given: .located, locale: french)
        let seen = ProfileActionsCopy.positionStatus(recipients: 3, isGhost: false, locale: french)

        XCTAssertEqual(headline.systemImage, "eye")
        XCTAssertTrue(headline.text.hasPrefix(seen.text + " · "))
        XCTAssertFalse(headline.text.contains(LocationMapCopy.precisionPill(.exact)), "« Ce que je montre » porte la précision")
        XCTAssertFalse(headline.text.contains(LocationMapCopy.seenBy(3)), "la phrase ne s'écrit plus")
        XCTAssertTrue(headline.spoken.contains(LocationMapCopy.seenBy(3)), "VoiceOver la garde")
    }

    /// Mes Sangs me voient d'office (#24113) : sans aucun partage, ma fiche ne dit pas « personne ».
    func test_selfHeadline_onlyMyBloods_saysTheySeeMeLive_notNobody() {
        let french = Locale(identifier: "fr")
        let headline = UnifiedMapSelfCopy.headline(selfModel(viewers: 0, bloods: 2), given: .located, locale: french)

        XCTAssertEqual(headline.systemImage, UnifiedMapSelfCopy.bloodSymbol)
        XCTAssertTrue(headline.text.hasPrefix("2 · "))
        XCTAssertEqual(headline.spoken, UnifiedMapSelfCopy.bloodsSeeMe(2))
    }

    func test_selfHeadline_ghost_isPaused_likeTheProfile_whateverIsShared() {
        let french = Locale(identifier: "fr")
        let headline = UnifiedMapSelfCopy.headline(selfModel(viewers: 3, bloods: 2, ghost: true), given: .located,
                                                   locale: french)
        let paused = ProfileActionsCopy.positionStatus(recipients: 3, isGhost: true, locale: french)

        XCTAssertEqual(headline, UnifiedMapSelfStatus(systemImage: paused.systemImage, text: paused.text,
                                                      spoken: paused.spoken))
    }

    func test_selfHeadline_sharedAndBloods_theCountIsEveryoneWhoSeesMe_andSaysTheBloods() {
        let french = Locale(identifier: "fr")
        let headline = UnifiedMapSelfCopy.headline(selfModel(viewers: 1, bloods: 2), given: .located, locale: french)

        XCTAssertTrue(headline.text.hasPrefix("3 · "))
        XCTAssertTrue(headline.spoken.contains(UnifiedMapSelfCopy.bloodsSeeMe(2)))
    }

    func test_selfHandle_ghostOrOnlyBloods_isSaid_theCapsuleDoesNotSayIt() {
        let french = Locale(identifier: "fr")

        XCTAssertEqual(UnifiedMapSelfCopy.handleStatus(selfModel(viewers: 2, ghost: true), given: .located,
                                                       locale: french)?.systemImage, "theatermasks")
        XCTAssertEqual(UnifiedMapSelfCopy.handleStatus(selfModel(viewers: 0, bloods: 1), given: .located,
                                                       locale: french)?.systemImage, UnifiedMapSelfCopy.bloodSymbol)
    }

    /// Les signes de ma ligne se disent après « Ce que je montre » ; mes Sangs, eux, sont déjà dits en tête.
    func test_selfSignals_spoken_sayWhatIShow_notTheBloodsTwice() {
        let spoken = UnifiedMapSelfCopy.spoken([.precision(.exact), .battery, .bloods(2)])

        XCTAssertEqual(spoken, [UnifiedMapSelfCopy.shown, LocationMapCopy.precisionPill(.exact),
                                UnifiedMapSelfCopy.battery].joined(separator: ", "))
        XCTAssertNil(UnifiedMapSelfCopy.spoken([.bloods(2)]))
    }

    /// Ma ligne ne porte ses signes que si je partage, et aucun en fantôme.
    func test_selfSignals_onlyWhenShared_noneInGhost() {
        XCTAssertEqual(selfModel(viewers: 0, bloods: 2).signals, [])
        XCTAssertEqual(selfModel(viewers: 1, bloods: 2).signals, [.precision(.exact), .bloods(2)])
        XCTAssertEqual(selfModel(viewers: 1, bloods: 2, ghost: true).signals, [])
    }

    func test_selfHeadline_seenByNobody_matchesTheProfile() {
        let french = Locale(identifier: "fr")
        let headline = UnifiedMapSelfCopy.headline(selfModel(viewers: 0), given: .located, locale: french)
        let off = ProfileActionsCopy.positionStatus(recipients: 0, isGhost: false, locale: french)

        XCTAssertEqual(headline, UnifiedMapSelfStatus(systemImage: off.systemImage, text: off.text, spoken: off.spoken))
    }

    func test_traceAndRows_doNotRepeatWhatTheCardOrTheAvatarCarries() throws {
        let layers = AppSourceGuard.stripComments(try source("Meeshy/Features/UnifiedMap/UnifiedMapScreenLayers.swift"))
        let selfCard = AppSourceGuard.stripComments(try source("Meeshy/Features/UnifiedMap/UnifiedMapSelfCard.swift"))
        let zone = AppSourceGuard.stripComments(try source("Meeshy/Features/UnifiedMap/UnifiedMapZoneSheet.swift"))

        XCTAssertFalse(layers.contains("MeeshyBadge(.label(label)"), "la distance vit sur la fiche, plus sur le trait")
        XCTAssertFalse(layers.contains("LocationMapCopy.seenBy(count)"), "la capsule écrit « (œil) N »")
        XCTAssertFalse(selfCard.contains("circleBadge("), "le cercle ne s'écrit pas à côté de l'avatar qui le porte")
        XCTAssertFalse(zone.contains("levelImage:"), "idem dans la feuille de zone")
        XCTAssertTrue(zone.contains("label: Self.spoken(row"), "VoiceOver garde le cercle")
    }

    private func selfModel(viewers: Int, bloods: Int = 0, ghost: Bool = false) -> UnifiedMapSelfCardModel {
        let shares = (0..<viewers).map { UnifiedMapSelfShare(userId: "u\($0)", precision: .exact, until: nil) }
        return UnifiedMapSelfCardModel.make(shares: shares, known: [], someone: "Quelqu'un", sharesBattery: false,
                                            isFixedPoint: false, bloods: (0..<bloods).map { "s\($0)" },
                                            isGhost: ghost, now: Date())
    }

    // MARK: - Le bouton « ma position » se vide quand la carte est sur moi (#24118)

    private func viewport(centeredAt latitude: Double, _ longitude: Double, span: Double = 0.03) -> LocationMapViewport {
        LocationMapViewport(centerLatitude: latitude, centerLongitude: longitude, latitudeDelta: span,
                            longitudeDelta: span, width: 390, height: 844)
    }

    func test_locate_whenTheMapIsOnMe_isTheOutlinePin() {
        let me = UnifiedMapPoint(latitude: 48.8566, longitude: 2.3522)
        let isOnMe = UnifiedMapLocateGlyph.isOnMe(viewport(centeredAt: 48.8566, 2.3522), me: me)

        XCTAssertTrue(isOnMe)
        XCTAssertEqual(UnifiedMapLocateGlyph.symbol(isRefused: false, isOnMe: isOnMe), "location")
    }

    func test_locate_whenMyCardLiftsMeAboveTheCenter_stillCountsAsOnMe() {
        let me = UnifiedMapPoint(latitude: 48.8566 + 0.004, longitude: 2.3522)

        XCTAssertTrue(UnifiedMapLocateGlyph.isOnMe(viewport(centeredAt: 48.8566, 2.3522), me: me))
    }

    func test_locate_elsewhere_orTooFarOut_isTheFilledPin() {
        let me = UnifiedMapPoint(latitude: 48.8566, longitude: 2.3522)
        let elsewhere = UnifiedMapLocateGlyph.isOnMe(viewport(centeredAt: 45.7640, 4.8357), me: me)
        let farOut = UnifiedMapLocateGlyph.isOnMe(viewport(centeredAt: 48.8566, 2.3522, span: 20), me: me)

        XCTAssertFalse(elsewhere)
        XCTAssertFalse(farOut)
        XCTAssertEqual(UnifiedMapLocateGlyph.symbol(isRefused: false, isOnMe: false), "location.fill")
    }

    func test_locate_withoutPositionOrViewport_isNeverOnMe_andRefusalWins() {
        XCTAssertFalse(UnifiedMapLocateGlyph.isOnMe(nil, me: UnifiedMapPoint(latitude: 1, longitude: 1)))
        XCTAssertFalse(UnifiedMapLocateGlyph.isOnMe(viewport(centeredAt: 1, 1), me: nil))
        XCTAssertEqual(UnifiedMapLocateGlyph.symbol(isRefused: true, isOnMe: true), "location.slash")
    }

    private func source(_ path: String) throws -> String {
        let root = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
        return try String(contentsOf: root.appendingPathComponent(path), encoding: .utf8)
    }
}
