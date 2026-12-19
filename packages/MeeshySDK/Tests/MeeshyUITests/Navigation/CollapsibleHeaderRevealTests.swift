import XCTest
import SwiftUI
@testable import MeeshyUI

// Pure-logic suite — NOT @MainActor (MeeshyUI defaultIsolation is MainActor;
// the function under test is `nonisolated`, so the test must stay off the actor).
final class CollapsibleHeaderRevealTests: XCTestCase {

    func test_revealOpacity_atRest_isZero() {
        XCTAssertEqual(CollapsibleHeader<EmptyView, EmptyView, EmptyView, EmptyView>.revealOpacity(forProgress: 0), 0, accuracy: 0.0001)
    }

    func test_revealOpacity_belowStartThreshold_isZero() {
        XCTAssertEqual(CollapsibleHeader<EmptyView, EmptyView, EmptyView, EmptyView>.revealOpacity(forProgress: 0.5), 0, accuracy: 0.0001)
    }

    func test_revealOpacity_atStartThreshold_isZero() {
        XCTAssertEqual(CollapsibleHeader<EmptyView, EmptyView, EmptyView, EmptyView>.revealOpacity(forProgress: 0.6), 0, accuracy: 0.0001)
    }

    func test_revealOpacity_fullyCollapsed_isOne() {
        XCTAssertEqual(CollapsibleHeader<EmptyView, EmptyView, EmptyView, EmptyView>.revealOpacity(forProgress: 1), 1, accuracy: 0.0001)
    }

    func test_revealOpacity_midReveal_isHalf() {
        // start=0.6 → midpoint of the reveal band [0.6, 1.0] is 0.8
        XCTAssertEqual(CollapsibleHeader<EmptyView, EmptyView, EmptyView, EmptyView>.revealOpacity(forProgress: 0.8), 0.5, accuracy: 0.0001)
    }

    func test_revealOpacity_isClampedAboveOne() {
        XCTAssertEqual(CollapsibleHeader<EmptyView, EmptyView, EmptyView, EmptyView>.revealOpacity(forProgress: 1.5), 1, accuracy: 0.0001)
    }

    // MARK: - pinnedAccessoryReveal

    private func reveal(_ offset: CGFloat, start: CGFloat = 70, end: CGFloat = 140) -> CGFloat {
        CollapsibleHeaderMetrics.pinnedAccessoryReveal(scrollOffset: offset, start: start, end: end)
    }

    func test_pinnedAccessoryReveal_atRest_isZero() {
        XCTAssertEqual(reveal(0), 0, accuracy: 0.0001)
    }

    func test_pinnedAccessoryReveal_beforeStart_isZero() {
        // scrolled 50pt (offset -50), start is 70 → still hidden
        XCTAssertEqual(reveal(-50), 0, accuracy: 0.0001)
    }

    func test_pinnedAccessoryReveal_atStart_isZero() {
        XCTAssertEqual(reveal(-70), 0, accuracy: 0.0001)
    }

    func test_pinnedAccessoryReveal_midBand_isHalf() {
        // midpoint of [70, 140] is 105
        XCTAssertEqual(reveal(-105), 0.5, accuracy: 0.0001)
    }

    func test_pinnedAccessoryReveal_atEnd_isOne() {
        XCTAssertEqual(reveal(-140), 1, accuracy: 0.0001)
    }

    func test_pinnedAccessoryReveal_pastEnd_isClampedToOne() {
        XCTAssertEqual(reveal(-300), 1, accuracy: 0.0001)
    }

    func test_pinnedAccessoryReveal_positiveOverscroll_isZero() {
        // pull-to-refresh overscroll (positive offset) must never reveal
        XCTAssertEqual(reveal(40), 0, accuracy: 0.0001)
    }

    func test_pinnedAccessoryReveal_degenerateBand_isStep() {
        // start == end → step function at the threshold
        XCTAssertEqual(reveal(-100, start: 120, end: 120), 0, accuracy: 0.0001)
        XCTAssertEqual(reveal(-120, start: 120, end: 120), 1, accuracy: 0.0001)
    }

    // MARK: - pinnedBandReveal
    //
    // La bande compacte de stories se pose SOUS la barre une fois le grand rail
    // passé derrière elle (#24573). Sa courbe est NOMMÉE, sans bornes à
    // repasser : la bande côté app s'y dimensionne, et deux appelants qui
    // recopient 78/148 finissent par diverger. La barre, elle, ne la lit pas :
    // son titre et ses actions ne cèdent rien.

    private func band(_ offset: CGFloat) -> CGFloat {
        CollapsibleHeaderMetrics.pinnedBandReveal(scrollOffset: offset)
    }

    func test_pinnedBandReveal_atRest_theBandIsAbsent() {
        XCTAssertEqual(band(0), 0, accuracy: 0.0001)
    }

    func test_pinnedBandReveal_whileTheLargeRailIsStillVisible_theBandStaysAbsent() {
        // Le grand rail est encore visible sous l'en-tête : poser déjà la bande
        // afficherait la même rangée deux fois.
        XCTAssertEqual(band(-CollapsibleHeaderMetrics.pinnedBandRevealStart), 0, accuracy: 0.0001)
    }

    func test_pinnedBandReveal_midWay_isHalf() {
        let start = CollapsibleHeaderMetrics.pinnedBandRevealStart
        let end = CollapsibleHeaderMetrics.pinnedBandRevealEnd
        XCTAssertEqual(band(-(start + end) / 2), 0.5, accuracy: 0.0001)
    }

    func test_pinnedBandReveal_onceTheLargeRailIsGone_theBandIsFullyPosed() {
        XCTAssertEqual(band(-CollapsibleHeaderMetrics.pinnedBandRevealEnd), 1, accuracy: 0.0001)
        XCTAssertEqual(band(-600), 1, accuracy: 0.0001)
    }

    func test_pinnedBandReveal_overscroll_neverRevealsTheBand() {
        // Pull-to-refresh : offset positif. La bande n'a rien à y faire.
        XCTAssertEqual(band(90), 0, accuracy: 0.0001)
    }

    func test_theBandStartsOnlyAfterTheBarHasFullyCollapsed() {
        // La bande ne commence QU'APRÈS la fin du repli de la barre (progress
        // atteint 1 à 60 pt) : sinon la barre rétrécirait pendant que la bande
        // pousse sous elle, deux mouvements pour un seul geste.
        XCTAssertGreaterThan(CollapsibleHeaderMetrics.pinnedBandRevealStart, 60)
        XCTAssertGreaterThan(
            CollapsibleHeaderMetrics.pinnedBandRevealEnd,
            CollapsibleHeaderMetrics.pinnedBandRevealStart
        )
    }

    func test_theBandHasItsOwnRow_theBarKeepsItsStandardHeight() {
        // La bande s'AJOUTE à la barre repliée au lieu de s'y loger : le chrome
        // épinglé est leur somme, et la barre ne grandit plus pour elle.
        XCTAssertEqual(
            CollapsibleHeaderMetrics.pinnedChromeHeight,
            CollapsibleHeaderMetrics.collapsedHeight + CollapsibleHeaderMetrics.pinnedBandHeight,
            accuracy: 0.0001
        )
        // Une rangée d'anneaux compacts (36 pt + 6 pt d'anneau) y tient.
        XCTAssertGreaterThanOrEqual(CollapsibleHeaderMetrics.pinnedBandHeight, 42)
    }
}
