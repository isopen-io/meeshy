import XCTest
import SwiftUI
import MeeshySDK
import MeeshyUI
@testable import Meeshy

// MARK: - L'en-tête de l'aperçu et la flamme du jour (#9031)

// Demande porteur du 2026-10-01 : dans l'aperçu tiré d'une notification, le
// bouton « agrandir » remplace la loupe, et l'avatar montre la pile des plus
// actifs puis l'interlocuteur ou le groupe. Sous l'avatar de l'en-tête replié,
// une flamme porte les points du jour ; elle rejoue son effet à chaque envoi,
// disparaît au toucher et revient après un dépliement. Le dépliement et le
// masquage sont retenus par conversation, sur l'appareil.
@MainActor
final class ConversationHeaderFlameTests: XCTestCase {

    // MARK: - La hauteur que l'en-tête déclare (#26152)

    /// Les valeurs relevées pendant le gel : 60 écritures en quatre secondes, sans fin, pour 0,22 pt.
    func test_headerBottom_oscillatingUnderAPoint_isWrittenOnce() {
        let measures: [CGFloat] = (0..<60).map { $0.isMultiple(of: 2) ? 71.207472959684978 : 71.429695181907221 }
        XCTAssertEqual(writes(measures, from: 0), [71.207472959684978])
        XCTAssertEqual(writes([71.9, 72.1, 71.9, 72.1], from: 71.9), [], "de part et d'autre d'un entier non plus")
    }

    func test_headerBottom_followsTheFlameThatArrivesAndLeaves() {
        XCTAssertEqual(writes([71.2, 0, 71.4], from: 0), [71.2, 0, 71.4])
        XCTAssertEqual(writes([67], from: 66), [67], "un point est un mouvement")
    }

    func test_headerBottom_slowDrift_endsUpWritten() {
        XCTAssertEqual(writes([66.4, 66.8, 67.2, 67.6], from: 66), [67.2], "comparé à la valeur écrite, pas à la dernière reçue")
    }

    /// Le panneau s'arrête où le doigt s'arrête : à toute hauteur, la mesure qui tremble ne s'écrit plus.
    func test_headerBottom_fingerStoppedAnywhere_writesNothingMore() {
        for stop in stride(from: CGFloat(12.05), through: 90, by: 3.37) {
            let slide: [CGFloat] = stride(from: CGFloat(0), through: stop, by: 0.3).map { $0 } + [stop]
            let trembling: [CGFloat] = (0..<20).map { $0.isMultiple(of: 2) ? stop : stop + 0.2222 }
            let settled = writes(slide + trembling.prefix(2), from: 0).last ?? 0
            XCTAssertEqual(writes(trembling, from: settled), [], "arrêt à \(stop)")
        }
    }

    func test_headerBottom_bothMeasuresGoThroughTheThreshold() throws {
        let view = try String(contentsOf: Self.appFile("Meeshy/Features/Main/Views/ConversationView.swift"), encoding: .utf8)
        for (callback, field) in [("onBandHeightChange", "bandHeight"), ("onHangingBottomChange", "hangingBottom")] {
            XCTAssertTrue(view.contains("\(callback): { if ConversationHeaderState.hasMoved(from: headerState.\(field), to: $0) { headerState.\(field) = $0 } }"), callback)
        }
    }

    private func writes(_ measures: [CGFloat], from start: CGFloat) -> [CGFloat] {
        measures.reduce(into: (last: start, all: [CGFloat]())) { state, measured in
            guard ConversationHeaderState.hasMoved(from: state.last, to: measured) else { return }
            state = (measured, state.all + [measured])
        }.all
    }

    // MARK: - La disposition

    func test_resolve_previewMode_showsTheIdentityAvatars() {
        XCTAssertTrue(ConversationHeaderLayout.resolve(previewMode: true, showOptions: false).avatarShowsIdentity)
    }

    func test_resolve_fullConversationFolded_showsTheSingleAvatarWithItsFlame() {
        XCTAssertFalse(ConversationHeaderLayout.resolve(previewMode: false, showOptions: false).avatarShowsIdentity)
    }

    func test_resolve_fullConversationUnfolded_showsTheIdentityAvatars() {
        XCTAssertTrue(ConversationHeaderLayout.resolve(previewMode: false, showOptions: true).avatarShowsIdentity)
    }

    func test_headerButtonsCluster_previewPutsOpenFullInTheSearchSlot() throws {
        let source = AppSourceGuard.stripComments(try AppSourceGuard.conversationViewSource())
        XCTAssertTrue(source.contains("searchButton: { headerSearchSlot }"))
        let band = AppSourceGuard.stripComments(try String(
            contentsOf: Self.appFile("Meeshy/Features/Main/Views/ConversationExpandedHeaderBand.swift"),
            encoding: .utf8))
        let slot = try XCTUnwrap(band.range(of: "struct ConversationHeaderSearchSlot: View {"),
                                 "l'emplacement de la recherche vit avec la bande de l'en-tête déplié (#11074)")
        let body = String(band[slot.upperBound...].prefix(600))
        XCTAssertTrue(body.contains("if previewMode {") && body.contains("ConversationHeaderOpenFullButton(")
                        && body.contains("} else {") && body.contains("ConversationHeaderSearchButton("),
                      "« agrandir » remplace la loupe, il ne s'ajoute plus après elle")
    }

    // MARK: - La visibilité de la flamme

    func test_isShown_foldedWithPointsAndNotDismissed_showsTheFlame() {
        XCTAssertTrue(HeaderFlameVisibility.isShown(headerExpanded: false, dismissed: false, hasEngagement: true))
    }

    func test_isShown_unfolded_hidesTheFlame() {
        XCTAssertFalse(HeaderFlameVisibility.isShown(headerExpanded: true, dismissed: false, hasEngagement: true))
    }

    func test_isShown_dismissed_hidesTheFlame() {
        XCTAssertFalse(HeaderFlameVisibility.isShown(headerExpanded: false, dismissed: true, hasEngagement: true))
    }

    func test_isShown_withoutEngagement_hidesTheFlame() {
        XCTAssertFalse(HeaderFlameVisibility.isShown(headerExpanded: false, dismissed: false, hasEngagement: false))
    }

    func test_dismissed_afterUnfolding_isCleared() {
        XCTAssertFalse(HeaderFlameVisibility.dismissed(afterHeaderExpanded: true, wasDismissed: true))
    }

    func test_dismissed_afterFolding_isKept() {
        XCTAssertTrue(HeaderFlameVisibility.dismissed(afterHeaderExpanded: false, wasDismissed: true))
        XCTAssertFalse(HeaderFlameVisibility.dismissed(afterHeaderExpanded: false, wasDismissed: false))
    }

    // MARK: - La lueur rejoint la flamme, qui s'allume (#9044)

    func test_glowHead_startsAndEndsUnderTheAvatar_whereTheFlameSits() {
        XCTAssertEqual(HeaderFlameOrbit.glowHead(at: 0).degrees, 90, accuracy: 0.001)
        XCTAssertEqual(HeaderFlameOrbit.glowHead(at: HeaderFlameOrbit.orbitShare).degrees, 450, accuracy: 0.001,
                       "la lueur fait UN tour et finit sous l'avatar, sur la flamme")
    }

    func test_glowHead_halfwayThroughTheTurn_isAboveTheAvatar() {
        XCTAssertEqual(HeaderFlameOrbit.glowHead(at: HeaderFlameOrbit.orbitShare / 2).degrees, 270, accuracy: 0.001)
    }

    func test_glowLength_collapsesIntoTheFlameOnArrival() {
        XCTAssertEqual(HeaderFlameOrbit.glowLength(at: 0), 0, accuracy: 0.001)
        XCTAssertGreaterThan(HeaderFlameOrbit.glowLength(at: HeaderFlameOrbit.orbitShare / 2), 0.2)
        XCTAssertEqual(HeaderFlameOrbit.glowLength(at: HeaderFlameOrbit.orbitShare), 0, accuracy: 0.001)
        XCTAssertEqual(HeaderFlameOrbit.glowOpacity(at: 0.9), 0, accuracy: 0.001)
    }

    func test_flame_isDimWhileTheGlowTurns_andLightsUpWhenItArrives() {
        XCTAssertEqual(HeaderFlameOrbit.flameOpacity(at: 0), 1, accuracy: 0.001)
        XCTAssertLessThan(HeaderFlameOrbit.flameOpacity(at: HeaderFlameOrbit.orbitShare * 0.6), 0.5)
        XCTAssertEqual(HeaderFlameOrbit.flameOpacity(at: HeaderFlameOrbit.orbitShare), 1, accuracy: 0.001)
        XCTAssertEqual(HeaderFlameOrbit.flameOpacity(at: 1), 1, accuracy: 0.001)
    }

    func test_flame_staysStillDuringTheTurn_thenBurnsAndGrowsOnArrival() {
        let midTurn = HeaderFlameOrbit.orbitShare / 2
        XCTAssertEqual(HeaderFlameOrbit.flameScale(at: midTurn), 1, accuracy: 0.001,
                       "la flamme ne tourne pas et ne grossit pas tant que la lueur fait le tour")
        XCTAssertEqual(HeaderFlameOrbit.burn(at: midTurn), .still)
        let midIgnition = (HeaderFlameOrbit.orbitShare + HeaderFlameOrbit.ignitionEnd) / 2
        XCTAssertGreaterThan(HeaderFlameOrbit.flameScale(at: midIgnition), 1.4)
        XCTAssertNotEqual(HeaderFlameOrbit.burn(at: midIgnition + 0.03), .still, "la flamme vacille en brûlant")
        XCTAssertEqual(HeaderFlameOrbit.flameScale(at: 1), 1, accuracy: 0.001)
        XCTAssertEqual(HeaderFlameOrbit.burn(at: 1), .still)
    }

    func test_tongues_riseFromTheFlameWhileItBurns_andAreGoneAtRest() {
        for index in 0..<HeaderFlameOrbit.tongueCount {
            XCTAssertEqual(HeaderFlameOrbit.tongue(index, at: HeaderFlameOrbit.orbitShare / 2).opacity, 0, accuracy: 0.001)
            XCTAssertEqual(HeaderFlameOrbit.tongue(index, at: 1).opacity, 0, accuracy: 0.001)
        }
        let rising = (0..<HeaderFlameOrbit.tongueCount).map {
            HeaderFlameOrbit.tongue($0, at: (HeaderFlameOrbit.orbitShare + HeaderFlameOrbit.ignitionEnd) / 2)
        }
        XCTAssertTrue(rising.contains { $0.opacity > 0.3 && $0.rise > 0 }, "des mèches montent de la flamme qui brûle")
    }

    func test_valueRelease_comesAfterTheFlameHasCaught() {
        XCTAssertGreaterThan(HeaderFlameOrbit.valueRelease, (HeaderFlameOrbit.orbitShare + HeaderFlameOrbit.ignitionEnd) / 2)
        XCTAssertLessThan(HeaderFlameOrbit.valueRelease, 1)
    }

    func test_law_outOfRangeProgress_isClamped() {
        XCTAssertEqual(HeaderFlameOrbit.flameScale(at: -1), HeaderFlameOrbit.flameScale(at: 0))
        XCTAssertEqual(HeaderFlameOrbit.glowHead(at: 2), HeaderFlameOrbit.glowHead(at: 1))
    }

    // MARK: - Rien sans série en cours, et les totaux abrégés (#9044)

    private func engagement(total: Int = 120, today: Int = 12, streak: Int = 4) -> ConversationEngagementSnapshot {
        ConversationEngagementSnapshot(conversationId: "c", totalPoints: total, todayPoints: today,
                                       streakDays: streak, day: "2026-10-01")
    }

    // MARK: - Ce que la flamme occupe sous la bande (#25194)

    func test_hangingBottom_shownFlame_endsBelowTheAvatarByItsGapAndHeight() {
        XCTAssertEqual(HeaderFlameHanging.bottom(avatarBottom: 60, flameHeight: 14), 60 + HeaderFlameHanging.gapUnderAvatar + 14)
    }

    func test_hangingBottom_noFlame_hangsNothing() {
        XCTAssertEqual(HeaderFlameHanging.bottom(avatarBottom: 60, flameHeight: nil), 0)
    }

    /// Centrée sous l'avatar tant qu'elle tient ; plus large, elle s'ouvre vers le titre, jamais vers le bord de l'écran (#26174).
    func test_hangingInset_keepsTheFlameWithinItsOverhang() {
        let widest = 44 + 2 * HeaderFlameHanging.overhang
        XCTAssertEqual(HeaderFlameHanging.trailingInset(flameWidth: 60, avatarDiameter: 44), 0)
        XCTAssertEqual(HeaderFlameHanging.trailingInset(flameWidth: widest, avatarDiameter: 44), 0)
        XCTAssertEqual(HeaderFlameHanging.trailingInset(flameWidth: widest + 20, avatarDiameter: 44), 20)
    }

    func test_headerFlame_withoutARunningStreak_showsNothing() {
        XCTAssertTrue(HeaderFlameVisibility.hasRunningStreak(engagement()))
        XCTAssertFalse(HeaderFlameVisibility.hasRunningStreak(engagement(streak: 0)))
        XCTAssertFalse(HeaderFlameVisibility.hasRunningStreak(nil))
    }

    func test_headerCallButtons_doNotCarryTheEngagementPill() throws {
        let source = AppSourceGuard.stripComments(try AppSourceGuard.conversationViewSource())
        let cluster = try XCTUnwrap(source.range(of: "var headerCallButtons: ConversationHeaderCallCluster {"))
        let end = try XCTUnwrap(source.range(of: "private func headerCalleeName", range: cluster.upperBound..<source.endIndex))
        XCTAssertFalse(source[cluster.upperBound..<end.lowerBound].contains("headerEngagementBadge"),
                       "repliée ou en aperçu, la pastille ne s'affiche pas")
    }

    func test_engagementPill_showsStreakDotTotal_withoutTodayInParentheses() {
        let pill = ConversationEngagementPill(snapshot: engagement(), accentColor: "FF0000")
        XCTAssertEqual(pill?.text, "4 · 120")
    }

    func test_engagementPill_withoutARunningStreak_showsTheTotalAlone_withoutFlame() {
        let pill = ConversationEngagementPill(snapshot: engagement(streak: 0), accentColor: "FF0000")
        XCTAssertEqual(pill?.streakDays, 0)
        XCTAssertEqual(pill?.text, "120")
        XCTAssertNil(ConversationEngagementPill(snapshot: engagement(total: 0, streak: 0), accentColor: "FF0000"))
    }

    // MARK: - L'heure et les points de la liste au défilement (#9571)

    func test_rowMeta_isHiddenAtRest_revealedByScroll() {
        let reveal = LentilleRowMetaReveal()
        XCTAssertFalse(reveal.isRevealed)
        reveal.noteScroll()
        XCTAssertTrue(reveal.isRevealed)
        reveal.hide()
        XCTAssertFalse(reveal.isRevealed)
    }

    func test_rowMeta_opening_revealsOnce_onTheFirstRowOnly() {
        let reveal = LentilleRowMetaReveal()
        reveal.noteRowShown()
        XCTAssertFalse(reveal.isRevealed, "sans ouverture armée, une rangée posée ne révèle rien")
        reveal.armOpening()
        reveal.noteRowShown()
        XCTAssertTrue(reveal.isRevealed)
        reveal.hide()
        reveal.noteRowShown()
        XCTAssertFalse(reveal.isRevealed, "une seule fois par ouverture")
    }

    func test_rowMeta_fadesOnlyTheTimeAndPoints_andVoiceOverStillSaysThem() throws {
        let source = try AppSourceGuard.unit("Meeshy/Features/Lens/Row/LentilleConversationRow.swift")
        XCTAssertTrue(source.contains("LentilleRowMetaFade(alwaysVisible: magnification != nil)"))
        let shown = ConversationEngagementSnapshot(conversationId: "c", totalPoints: 120, todayPoints: 0, streakDays: 0, day: "2026-10-07")
        XCTAssertEqual(LentilleConversationRow.spokenPoints(shown), ConversationEngagementPill.totalAccessibilityText(120))
        XCTAssertNil(LentilleConversationRow.spokenPoints(nil))
    }

    func test_totals_areAbbreviated_inTheReadersLocale() {
        let english = Locale(identifier: "en_US")
        let pill = ConversationEngagementPill(snapshot: engagement(total: 1_234), accentColor: "FF0000", locale: english)
        XCTAssertEqual(pill?.text, "4 · \(CompactCountLabel.text(1_234, locale: english))")
        XCTAssertEqual(CompactCountLabel.text(1_234, locale: english), "1.2K")
        let mark = ConversationStreakMark(snapshot: engagement(total: 2_500_000), locale: english)
        XCTAssertEqual(mark?.totalText, "2.5M")
    }

    // MARK: - La mémoire, par conversation

    private func makeSUT() -> (sut: ConversationHeaderMemory, defaults: UserDefaults) {
        let suite = "ConversationHeaderFlameTests.\(UUID().uuidString)"
        let defaults = UserDefaults(suiteName: suite)!
        defaults.removePersistentDomain(forName: suite)
        return (ConversationHeaderMemory(defaults: defaults), defaults)
    }

    func test_memory_remembersTheUnfoldedHeaderPerConversation() {
        let (sut, _) = makeSUT()
        sut.setExpanded(true, for: "c1")

        XCTAssertTrue(sut.isExpanded("c1"))
        XCTAssertFalse(sut.isExpanded("c2"))
    }

    func test_memory_foldingForgetsTheUnfoldedHeader() {
        let (sut, _) = makeSUT()
        sut.setExpanded(true, for: "c1")
        sut.setExpanded(false, for: "c1")

        XCTAssertFalse(sut.isExpanded("c1"))
    }

    func test_memory_remembersTheDismissedFlameAcrossInstances() {
        let (sut, defaults) = makeSUT()
        sut.setFlameDismissed(true, for: "c1")

        let reopened = ConversationHeaderMemory(defaults: defaults)
        XCTAssertTrue(reopened.isFlameDismissed("c1"))
        XCTAssertFalse(reopened.isExpanded("c1"), "masquer la flamme ne déplie rien")
    }

    func test_memory_ignoresAnEmptyConversationId() {
        let (sut, defaults) = makeSUT()
        sut.setExpanded(true, for: "")

        XCTAssertNil(defaults.stringArray(forKey: ConversationHeaderMemory.expandedKey))
    }

    // MARK: - Le rejeu à chaque envoi

    func test_sendMessage_firesTheFlameReplayAfterTheEligibilityGuard() throws {
        let send = try String(contentsOf: Self.appFile("Meeshy/Features/Main/ViewModels/ConversationViewModel+Send.swift"), encoding: .utf8)
        let code = AppSourceGuard.stripComments(send)
        guard let guardRange = code.range(of: "guard SendEligibility.canSend("),
              let departureRange = code.range(of: "MessageDeparture().mark(outgoing, in: conversationId)") else {
            return XCTFail("l'envoi doit marquer son départ, qui signale la flamme de sa conversation")
        }
        XCTAssertLessThan(guardRange.lowerBound, departureRange.lowerBound,
                          "un envoi refusé par la garde ne fait pas jouer la flamme")
        let departure = AppSourceGuard.stripComments(try String(contentsOf: Self.appFile("Meeshy/Features/Main/ViewModels/Conversation/MessageDeparture.swift"), encoding: .utf8))
        XCTAssertTrue(departure.contains("HeaderFlameReplay.messageSent(in: conversationId)"),
                      "le départ d'un message fait jouer la flamme de sa conversation")
    }

    func test_replaySignal_carriesTheConversationId() {
        var received: [String] = []
        let cancellable = HeaderFlameReplay.sent.sink { received.append($0) }
        HeaderFlameReplay.messageSent(in: "c42")
        cancellable.cancel()

        XCTAssertEqual(received, ["c42"])
    }

    // MARK: - Le toucher ouvre la série (#17770)

    func test_cardModel_runningStreak_carriesStreakTodayAndTotal() {
        let model = HeaderFlameCardModel.make(engagement(total: 340, today: 40, streak: 12))
        XCTAssertEqual(model, HeaderFlameCardModel(streakDays: 12, todayPoints: 40, totalPoints: 340))
    }

    func test_cardModel_withoutStreakOrSnapshot_isNil() {
        XCTAssertNil(HeaderFlameCardModel.make(engagement(streak: 0)))
        XCTAssertNil(HeaderFlameCardModel.make(nil))
    }

    func test_flameButton_opensTheCardInsteadOfDismissing() throws {
        let source = AppSourceGuard.stripComments(try String(
            contentsOf: Self.appFile("Meeshy/Features/Main/Views/ConversationHeaderFlame.swift"), encoding: .utf8))
        let start = try XCTUnwrap(source.range(of: "private func flameButton("))
        let body = String(source[start.upperBound...].prefix(700))
        XCTAssertFalse(body.contains("Button(action: onDismiss)"), "le premier toucher ne masque plus la flamme")
        XCTAssertTrue(body.contains("isCardOpen.toggle()"), "le toucher ouvre la carte de la série")
        XCTAssertTrue(source.contains("HeaderFlameCard("), "la carte est rendue")
    }

    func test_header_wiresOpenGameToProgression() throws {
        let header = AppSourceGuard.stripComments(try String(
            contentsOf: Self.appFile("Meeshy/Features/Main/Views/ConversationView+Header.swift"), encoding: .utf8))
        XCTAssertTrue(header.contains("onOpenGame: { router.push(.progression) }"),
                      "« Voir le jeu » mène à la Progression, comme le Profil")
        XCTAssertTrue(header.contains("onOpenGame: onOpenGame"))
    }

    // MARK: - La pastille dépliée ouvre la même carte (#17987)

    func test_pillTap_runningStreak_opensTheSameCardAsTheFoldedFlame() {
        let snapshot = engagement(total: 340, today: 40, streak: 12)
        XCTAssertEqual(ConversationEngagementPillTap.of(snapshot), .flameCard(HeaderFlameCardModel.make(snapshot)!))
    }

    func test_pillTap_totalAlone_leadsToTheLegend() {
        XCTAssertEqual(ConversationEngagementPillTap.of(engagement(streak: 0)), .legend)
    }

    func test_pillTap_withoutPoints_doesNothing() {
        XCTAssertNil(ConversationEngagementPillTap.of(engagement(total: 0, streak: 0)))
        XCTAssertNil(ConversationEngagementPillTap.of(nil))
    }

    func test_expandedBadge_rendersTheFlameCard_andTheHeaderWiresItsActions() throws {
        let band = AppSourceGuard.stripComments(try String(
            contentsOf: Self.appFile("Meeshy/Features/Main/Components/ConversationEngagementPill.swift"), encoding: .utf8))
        let start = try XCTUnwrap(band.range(of: "struct ConversationEngagementBadge: View {"))
        let badge = String(band[start.upperBound...].prefix(2_400))
        XCTAssertTrue(badge.contains("HeaderFlameCard("), "la pastille dépliée ouvre la carte de la Flamme")
        XCTAssertTrue(badge.contains("anchoredBubble("), "même bulle ancrée que la flamme repliée")
        let header = AppSourceGuard.stripComments(try String(
            contentsOf: Self.appFile("Meeshy/Features/Main/Views/ConversationView+Header.swift"), encoding: .utf8))
        let row = try XCTUnwrap(header.range(of: "ConversationHeaderTagsRow("))
        let call = String(header[row.upperBound...].prefix(500))
        XCTAssertTrue(call.contains("onOpenGame: { router.push(.progression) }"), "« Voir le jeu » mène à Ma Légende")
        XCTAssertTrue(call.contains("onHideFlame: { dismissHeaderFlame() }"), "« Masquer la flamme » masque la même flamme")
    }

    private static func appFile(_ relative: String) -> URL {
        URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .appendingPathComponent(relative)
    }
}

// MARK: - L'acte du Rêve qui avance, vu à l'envoi (#17367, tranche iOS #19716)

/// Miroir de `act-advance-pill.test.tsx` (web) : l'envoi arme le guet, la lecture suivante du bloc `game` dit l'acte
/// qui avance, et rien ne parle hors du guet ni sous « Jeu masqué ».
@MainActor
final class ConversationActAdvanceWatchTests: XCTestCase {

    private final class FakeSource: PlayerBannerSourcing, @unchecked Sendable {
        var cachedBlock: GameBlock?
        var fetchedBlock: GameBlock?
        private(set) var fetchCalls = 0

        func cached() async -> GameBlock? { cachedBlock }

        func fetch() async -> GameBlock? {
            fetchCalls += 1
            return fetchedBlock
        }
    }

    private final class Clock {
        var date = Date(timeIntervalSince1970: 1_800_000_000)
    }

    private func day(medium: Int) -> GameBlock {
        GameFixture.game(missions: [
            GameFixture.mission(id: "a", difficulty: .easy, target: 1, progress: 1),
            GameFixture.mission(id: "b", difficulty: .medium, target: 5, progress: medium),
            GameFixture.mission(id: "c", difficulty: .hard, target: 8, progress: 0),
        ])
    }

    private func makeSUT(cached: GameBlock?, hidden: Bool = false)
        -> (sut: ConversationActAdvanceWatch, source: FakeSource, clock: Clock, announced: () -> [GameActAdvance]) {
        let source = FakeSource()
        source.cachedBlock = cached
        let clock = Clock()
        var announced: [GameActAdvance] = []
        let sut = ConversationActAdvanceWatch(source: source, isHidden: { hidden }, now: { clock.date },
                                              announce: { announced.append($0) })
        return (sut, source, clock, { announced })
    }

    func test_receive_afterASend_showsTheActThatAdvanced_andAnnouncesItOnce() async {
        let (sut, _, _, announced) = makeSUT(cached: day(medium: 2))

        await sut.arm()
        sut.receive(day(medium: 3))

        let advance = GameActAdvance(difficulty: .medium, progress: 3, target: 5)
        XCTAssertEqual(sut.shown, advance)
        XCTAssertEqual(announced(), [advance], "VoiceOver l'entend une fois, sans que le focus quitte la saisie")
    }

    func test_receive_withoutASend_showsNothing() {
        let (sut, _, _, _) = makeSUT(cached: day(medium: 2))

        sut.receive(day(medium: 2))
        sut.receive(day(medium: 3))

        XCTAssertNil(sut.shown, "une avancée sans envoi (un autre appareil) ne s'attribue pas à cette conversation")
    }

    func test_receive_afterTheArmedWindow_showsNothing() async {
        let (sut, _, clock, _) = makeSUT(cached: day(medium: 2))
        await sut.arm()

        clock.date = clock.date.addingTimeInterval(ConversationActAdvanceWatch.armedSeconds + 1)
        sut.receive(day(medium: 3))

        XCTAssertNil(sut.shown)
    }

    func test_arm_whenTheGameIsHidden_showsNothingEvenWhenAnActAdvances() async {
        let (sut, _, _, announced) = makeSUT(cached: day(medium: 2), hidden: true)

        await sut.arm()
        sut.receive(day(medium: 3))

        XCTAssertNil(sut.shown)
        XCTAssertTrue(announced().isEmpty)
    }

    func test_receive_whenNoActMoved_showsNothing() async {
        let (sut, _, _, _) = makeSUT(cached: day(medium: 2))

        await sut.arm()
        sut.receive(day(medium: 2))

        XCTAssertNil(sut.shown)
    }

    func test_arm_withAnEmptyCache_takesTheFirstReadingAsBefore() async {
        let (sut, _, _, _) = makeSUT(cached: nil)

        await sut.arm()
        sut.receive(day(medium: 3))
        XCTAssertNil(sut.shown, "sans lecture d'avant, rien ne se compare : jamais une avancée inventée")

        sut.receive(day(medium: 4))
        XCTAssertEqual(sut.shown, GameActAdvance(difficulty: .medium, progress: 4, target: 5))
    }

    func test_missionsUpdated_whileArmed_rereadsTheBlockOnce_andShowsTheAdvance() async {
        let (sut, source, _, _) = makeSUT(cached: day(medium: 2))
        source.fetchedBlock = day(medium: 3)

        await sut.arm()
        await sut.missionsUpdated()

        XCTAssertEqual(source.fetchCalls, 1)
        XCTAssertEqual(sut.shown, GameActAdvance(difficulty: .medium, progress: 3, target: 5))
    }

    func test_missionsUpdated_withoutASend_sendsNoRequest() async {
        let (sut, source, _, _) = makeSUT(cached: day(medium: 2))

        await sut.missionsUpdated()

        XCTAssertEqual(source.fetchCalls, 0, "hors du guet, `game:missions-updated` ne coûte aucune requête ici")
    }

    func test_stateUpdated_carryingTheBlock_showsTheAdvanceWithoutARequest() async {
        let (sut, source, _, _) = makeSUT(cached: day(medium: 2))

        await sut.arm()
        await sut.stateUpdated(GameUpdatedEvent(gameRevision: 2, reason: "mission", game: day(medium: 3)))

        XCTAssertEqual(source.fetchCalls, 0)
        XCTAssertEqual(sut.shown, GameActAdvance(difficulty: .medium, progress: 3, target: 5))
    }

    func test_cacheWritten_whileArmed_readsTheCacheAndShowsTheAdvance() async {
        let (sut, source, _, _) = makeSUT(cached: day(medium: 2))
        await sut.arm()

        source.cachedBlock = day(medium: 3)
        await sut.cacheWritten()

        XCTAssertEqual(sut.shown, GameActAdvance(difficulty: .medium, progress: 3, target: 5))
    }

    func test_label_saysTheActAndItsProgress() {
        let label = ConversationActAdvancePill.label(for: GameActAdvance(difficulty: .medium, progress: 3, target: 5))

        XCTAssertTrue(label.contains(GameCopy.difficultyName(.medium)), label)
        XCTAssertTrue(label.contains("3") && label.contains("5"), label)
        XCTAssertFalse(label.contains("%"), "aucun spécificateur ne reste dans le texte rendu : \(label)")
    }
}
