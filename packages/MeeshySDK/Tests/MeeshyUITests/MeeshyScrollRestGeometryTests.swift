import XCTest
import SwiftUI
@testable import MeeshyUI

/// Repos d'un contenu REMONTÉ (`MeeshyScrollRestGeometry`, #24573).
///
/// Un écran dont le chrome épinglé est plus haut que son en-tête au repos
/// réserve la cote épinglée en `safeAreaInset`, puis remonte son contenu d'un
/// `topPadding` NÉGATIF pour qu'il repose sous l'en-tête. Le suivi de
/// défilement doit alors continuer de dire 0 au repos : la barre ne commence à
/// se replier qu'au premier point réellement défilé, et un tirer-pour-rafraîchir
/// ne s'arme pas tout seul.
final class MeeshyScrollRestGeometryTests: XCTestCase {

    // Liste de conversations, drapeau Lentille actif : en-tête déployé 64,
    // chrome épinglé 92 ⇒ remontée de 28.
    private let lift: CGFloat = CollapsibleHeaderMetrics.expandedHeight - CollapsibleHeaderMetrics.pinnedChromeHeight

    func test_theLiftIsNegative_inTheCaseThatMotivatesTheLaw() {
        XCTAssertLessThan(lift, 0)
    }

    func test_reportedOffset_liftedContentAtRest_isZero() {
        // Au repos, la sentinelle d'un contenu remonté de 28 pt se lit à −28.
        XCTAssertEqual(
            MeeshyScrollRestGeometry.reportedOffset(sentinelMinY: lift, topPadding: lift),
            0,
            accuracy: 0.0001
        )
    }

    func test_reportedOffset_liftedContentScrolled_countsOnlyTheScroll() {
        XCTAssertEqual(
            MeeshyScrollRestGeometry.reportedOffset(sentinelMinY: lift - 60, topPadding: lift),
            -60,
            accuracy: 0.0001
        )
    }

    func test_reportedOffset_liftedContentPulled_countsOnlyThePull() {
        XCTAssertEqual(
            MeeshyScrollRestGeometry.reportedOffset(sentinelMinY: lift + 40, topPadding: lift),
            40,
            accuracy: 0.0001
        )
    }

    func test_reportedOffset_withoutLift_isTheSentinelUnchanged() {
        // Aucun changement pour les écrans existants : marge nulle ou positive.
        XCTAssertEqual(MeeshyScrollRestGeometry.reportedOffset(sentinelMinY: -37, topPadding: 0), -37, accuracy: 0.0001)
        XCTAssertEqual(MeeshyScrollRestGeometry.reportedOffset(sentinelMinY: 64, topPadding: 64), 64, accuracy: 0.0001)
        XCTAssertEqual(MeeshyScrollRestGeometry.reportedOffset(sentinelMinY: 12, topPadding: 64), 12, accuracy: 0.0001)
    }

    func test_pullDistance_liftedContentAtRest_isZero() {
        XCTAssertEqual(MeeshyScrollRestGeometry.pullDistance(reportedOffset: 0, topPadding: lift), 0, accuracy: 0.0001)
    }

    func test_pullDistance_liftedContent_isThePullItself() {
        // La remontée ne s'ajoute pas au tirer : sans cette borne, 28 pt de
        // tirer fantôme armeraient l'indicateur au repos.
        XCTAssertEqual(MeeshyScrollRestGeometry.pullDistance(reportedOffset: 40, topPadding: lift), 40, accuracy: 0.0001)
    }

    func test_pullDistance_withPositivePadding_staysRelativeToThePadding() {
        // Comportement d'avant, inchangé : la sentinelle d'un contenu décalé de
        // 64 pt repose à 64, et le tirer se compte au-delà.
        XCTAssertEqual(MeeshyScrollRestGeometry.pullDistance(reportedOffset: 64, topPadding: 64), 0, accuracy: 0.0001)
        XCTAssertEqual(MeeshyScrollRestGeometry.pullDistance(reportedOffset: 104, topPadding: 64), 40, accuracy: 0.0001)
    }

    func test_pullDistance_scrolledContent_isNeverNegative() {
        XCTAssertEqual(MeeshyScrollRestGeometry.pullDistance(reportedOffset: -200, topPadding: lift), 0, accuracy: 0.0001)
        XCTAssertEqual(MeeshyScrollRestGeometry.pullDistance(reportedOffset: -200, topPadding: 64), 0, accuracy: 0.0001)
    }

    func test_theRestGeometryFeedsTheHeader_aLiftedListStartsCollapsingAtTheFirstScrolledPoint() {
        // Bout en bout sur les lois pures : au repos la bande est absente, et
        // elle est posée après la course canonique — la remontée n'avance ni ne
        // retarde rien.
        let atRest = MeeshyScrollRestGeometry.reportedOffset(sentinelMinY: lift, topPadding: lift)
        let scrolled = MeeshyScrollRestGeometry.reportedOffset(
            sentinelMinY: lift - CollapsibleHeaderMetrics.pinnedBandRevealEnd,
            topPadding: lift
        )
        XCTAssertEqual(CollapsibleHeaderMetrics.pinnedBandReveal(scrollOffset: atRest), 0, accuracy: 0.0001)
        XCTAssertEqual(CollapsibleHeaderMetrics.pinnedBandReveal(scrollOffset: scrolled), 1, accuracy: 0.0001)
    }
}
