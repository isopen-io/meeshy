import XCTest
@testable import Meeshy

// MARK: - La bulle « revenir en bas » : sur la barre, et seulement pendant un défilement franc (#24961)

// Demande du porteur (2026-12-19) : « mettre le bouton pour redescendre tout
// en bas de la conversation plus proche de la barre de saisie et le faire
// disparaître lorsqu'on ne bouge pas la conversation avec vélocité ! »
@MainActor
final class ScrollToBottomPresenceTests: XCTestCase {

    private typealias Law = ScrollToBottomPresenceLaw

    private func input(
        distanceToBottom: CGFloat = 1_200,
        velocityAwayFromBottom: CGFloat = 0,
        sinceLastFling: TimeInterval? = nil,
        unreadBelow: Int = 0,
        isDetachedFromPresent: Bool = false
    ) -> Law.Input {
        Law.Input(
            distanceToBottom: distanceToBottom,
            velocityAwayFromBottom: velocityAwayFromBottom,
            sinceLastFling: sinceLastFling,
            unreadBelow: unreadBelow,
            isDetachedFromPresent: isDetachedFromPresent
        )
    }

    // MARK: - La loi de visibilité

    func test_isVisible_flingAwayFromBottom_isTrue() {
        XCTAssertTrue(Law.isVisible(input(velocityAwayFromBottom: Law.flingVelocity + 1, sinceLastFling: 0)))
    }

    func test_isVisible_farFromBottomButStill_isFalse() {
        XCTAssertFalse(Law.isVisible(input()),
                       "Immobile, sans non-lu : la bulle n'a rien à dire, elle n'est pas là.")
    }

    func test_isVisible_slowReadingDrag_isFalse() {
        XCTAssertFalse(Law.isVisible(input(velocityAwayFromBottom: Law.flingVelocity / 3)),
                       "Un lecteur qui remonte doucement n'est pas un geste franc.")
    }

    func test_isVisible_fastMotionTowardsBottom_isFalse() {
        XCTAssertFalse(Law.isVisible(input(velocityAwayFromBottom: -Law.flingVelocity * 2)),
                       "Seul un geste qui ÉLOIGNE du bas fait paraître la bulle.")
    }

    func test_isVisible_withinTheLingerAfterTheLastFling_isTrue() {
        XCTAssertTrue(Law.isVisible(input(sinceLastFling: Law.linger - 0.1)))
    }

    func test_isVisible_onceTheLingerHasElapsed_isFalse() {
        XCTAssertFalse(Law.isVisible(input(sinceLastFling: Law.linger)))
    }

    func test_linger_isAboutOneAndAHalfSecond() {
        XCTAssertEqual(Law.linger, 1.5, accuracy: 0.001)
    }

    func test_isVisible_atBottom_isFalseEvenDuringAFling() {
        XCTAssertFalse(Law.isVisible(input(distanceToBottom: 0, velocityAwayFromBottom: Law.flingVelocity * 2, sinceLastFling: 0)))
        XCTAssertFalse(Law.isVisible(input(distanceToBottom: Law.atBottomDistance - 1, sinceLastFling: 0, unreadBelow: 3)),
                       "Jamais visible au bas, même avec des non-lus : ils sont à l'écran.")
    }

    /// Décision par défaut (#24961) : des non-lus sous le viewport font de la
    /// bulle une information ACTIONNABLE — elle reste, badge compris.
    func test_isVisible_unreadBelowWhileStill_isTrue() {
        XCTAssertTrue(Law.isVisible(input(unreadBelow: 2)))
    }

    /// #8001 : le bas d'une fenêtre SAUTÉE n'est pas le bas du fil, et la
    /// bulle y est le seul retour au présent. Une recherche de citation en
    /// cours y montre son attente.
    func test_isVisible_detachedFromPresent_isTrueEvenStillAtTheWindowBottom() {
        XCTAssertTrue(Law.isVisible(input(distanceToBottom: 0, isDetachedFromPresent: true)))
    }

    func test_atBottomDistance_isTheListNearBottomThreshold() {
        XCTAssertEqual(Law.atBottomDistance, MessageListViewController.nearBottomFollowThreshold,
                       "« au bas » se dit UNE fois : la bulle et la liste partagent leur seuil.")
    }

    // MARK: - Le compteur de vélocité

    func test_meter_fastFlickAwayFromBottom_measuresAFling() {
        var meter = ScrollVelocityMeter()
        _ = meter.sample(distanceFromBottom: 0, at: 10.000)
        _ = meter.sample(distanceFromBottom: 40, at: 10.016)
        let velocity = meter.sample(distanceFromBottom: 80, at: 10.032)

        XCTAssertGreaterThanOrEqual(velocity, Law.flingVelocity, "40 pt par image à 60 Hz, c'est ~2 500 pt/s")
    }

    func test_meter_slowDrag_staysBelowTheFlingVelocity() {
        var meter = ScrollVelocityMeter()
        _ = meter.sample(distanceFromBottom: 0, at: 10.000)
        _ = meter.sample(distanceFromBottom: 3, at: 10.016)
        let velocity = meter.sample(distanceFromBottom: 6, at: 10.032)

        XCTAssertLessThan(velocity, Law.flingVelocity)
        XCTAssertGreaterThan(velocity, 0)
    }

    func test_meter_motionTowardsBottom_isNegative() {
        var meter = ScrollVelocityMeter()
        _ = meter.sample(distanceFromBottom: 500, at: 10.000)
        XCTAssertLessThan(meter.sample(distanceFromBottom: 460, at: 10.016), 0)
    }

    func test_meter_afterAPause_restartsFromRest() {
        var meter = ScrollVelocityMeter()
        _ = meter.sample(distanceFromBottom: 0, at: 10.000)
        _ = meter.sample(distanceFromBottom: 40, at: 10.016)
        XCTAssertEqual(meter.sample(distanceFromBottom: 400, at: 12.000), 0,
                       "Un écart de deux secondes entre deux images n'est pas une vitesse.")
    }

    func test_meter_firstSample_isAtRest() {
        var meter = ScrollVelocityMeter()
        XCTAssertEqual(meter.sample(distanceFromBottom: 900, at: 5), 0)
    }

    // MARK: - L'objet observé par la seule branche du bouton

    private final class Clock {
        var now: TimeInterval = 100
    }

    private func makeSUT() -> (sut: ScrollToBottomPresence, clock: Clock) {
        let clock = Clock()
        let sut = ScrollToBottomPresence(clock: { clock.now })
        return (sut, clock)
    }

    private func fling(_ sut: ScrollToBottomPresence, clock: Clock, from start: CGFloat = 300) {
        var distance = start
        for _ in 0..<4 {
            clock.now += 0.016
            distance += 40
            sut.noteScroll(distanceFromBottom: distance, isUserDriven: true)
        }
    }

    func test_presence_startsHidden() {
        XCTAssertFalse(makeSUT().sut.isShown)
    }

    func test_presence_userFling_showsTheButton() {
        let (sut, clock) = makeSUT()
        fling(sut, clock: clock)
        XCTAssertTrue(sut.isShown)
    }

    func test_presence_programmaticMotion_neverCountsAsAFling() {
        let (sut, clock) = makeSUT()
        var distance: CGFloat = 300
        for _ in 0..<4 {
            clock.now += 0.016
            distance += 40
            sut.noteScroll(distanceFromBottom: distance, isUserDriven: false)
        }
        XCTAssertFalse(sut.isShown, "Un inset de clavier ou un saut programmé n'est pas un geste.")
    }

    func test_presence_stillAfterTheLinger_hidesTheButton() {
        let (sut, clock) = makeSUT()
        fling(sut, clock: clock)
        clock.now += Law.linger + 0.01
        sut.settle()
        XCTAssertFalse(sut.isShown)
    }

    func test_presence_stillButWithinTheLinger_keepsTheButton() {
        let (sut, clock) = makeSUT()
        fling(sut, clock: clock)
        clock.now += Law.linger / 2
        sut.settle()
        XCTAssertTrue(sut.isShown)
    }

    func test_presence_unreadBelowWhileStill_keepsTheButton() {
        let (sut, clock) = makeSUT()
        fling(sut, clock: clock)
        sut.update(ScrollToBottomHostFacts(unreadBelow: 1, isDetachedFromPresent: false))
        clock.now += Law.linger * 3
        sut.settle()
        XCTAssertTrue(sut.isShown)
    }

    func test_presence_reachingTheBottom_hidesTheButtonAtOnce() {
        let (sut, clock) = makeSUT()
        fling(sut, clock: clock)
        clock.now += 0.016
        sut.noteScroll(distanceFromBottom: 0, isUserDriven: true)
        XCTAssertFalse(sut.isShown)
    }

    func test_presence_jumpedWindow_showsTheButtonWithoutMotion() {
        let (sut, _) = makeSUT()
        sut.update(ScrollToBottomHostFacts(unreadBelow: 0, isDetachedFromPresent: true))
        XCTAssertTrue(sut.isShown)
    }

    func test_presence_hideDeadline_isTheLingerAfterTheLastFling() throws {
        let (sut, clock) = makeSUT()
        fling(sut, clock: clock)
        let deadline = try XCTUnwrap(sut.hideDeadline)
        XCTAssertEqual(deadline, clock.now + Law.linger, accuracy: 0.001)
    }

    // MARK: - Aucun re-rendu du fil

    private func source(_ relative: String) throws -> String {
        let ios = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent()
        return try String(contentsOf: ios.appendingPathComponent(relative), encoding: .utf8)
    }

    /// La vitesse ne réveille ni la conversation ni ses cellules : l'objet est
    /// un `let` NON publié du store, et seule la branche de la bulle l'observe.
    func test_presence_isObservedByTheButtonBranchOnly() throws {
        let store = try source("Meeshy/Features/Main/ViewModels/Conversation/ConversationStateStore.swift")
        XCTAssertTrue(store.contains("let bottomPresence = ScrollToBottomPresence()"))
        let stage = try source("Meeshy/Features/Main/Views/ConversationLayers/ConversationBodyStage.swift")
        XCTAssertTrue(stage.contains("@ObservedObject var presence: ScrollToBottomPresence"))
        let view = try source("Meeshy/Features/Main/Views/ConversationView.swift")
        XCTAssertFalse(view.contains("@StateObject var scrollToBottomPresence") || view.contains("@ObservedObject var bottomPresence"),
                       "La conversation ne s'abonne pas à la vitesse du fil.")
    }

    // MARK: - Le rouleau des pages anciennes (extrait du contrôleur, comportement inchangé)

    func test_olderPagination_withinFourScreensOfTheLoadedEdge_isDue() {
        XCTAssertTrue(MessageListOlderPagination.isDue(contentHeight: 10_000, frameHeight: 800, contentOffsetY: 6_500))
    }

    func test_olderPagination_farFromTheLoadedEdge_isNotDue() {
        XCTAssertFalse(MessageListOlderPagination.isDue(contentHeight: 10_000, frameHeight: 800, contentOffsetY: 1_000))
    }

    func test_olderPagination_contentShorterThanTheScreen_isNotDue() {
        XCTAssertFalse(MessageListOlderPagination.isDue(contentHeight: 600, frameHeight: 800, contentOffsetY: 0))
    }
}
