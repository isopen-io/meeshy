import XCTest
import SwiftUI
@testable import MeeshyUI

/// Une liste posée sous les disques flottants commence SOUS eux (#22115) : à
/// l'ouverture de la vue Amis, le Flux et le Menu, à leur place par défaut,
/// recouvraient l'en-tête « Amis 6 » puis la première demande en attente.
@MainActor
final class FloatingDiscsClearanceTests: XCTestCase {

    private let pro = FloatingButtonGeometry(
        screenSize: CGSize(width: 402, height: 874),
        safeArea: EdgeInsets(top: 62, leading: 0, bottom: 34, trailing: 0)
    )

    private var defaultDiscs: [CGRect] {
        pro.discFrames(
            feedStorage: FloatingButtonGeometry.defaultFeedStorage,
            menuStorage: FloatingButtonGeometry.defaultMenuStorage
        )
    }

    func test_discFrames_areTheTwoRestingDiscs_atTheirLaidOutCenters() {
        let layout = pro.layout(
            feedStorage: FloatingButtonGeometry.defaultFeedStorage,
            menuStorage: FloatingButtonGeometry.defaultMenuStorage
        )
        let frames = defaultDiscs

        XCTAssertEqual(frames.count, 2)
        XCTAssertEqual(frames[0].midX, layout.feed.x, accuracy: 0.001)
        XCTAssertEqual(frames[0].midY, layout.feed.y, accuracy: 0.001)
        XCTAssertEqual(frames[1].midY, layout.menu.y, accuracy: 0.001)
        XCTAssertEqual(frames[0].width, FloatingButtonGeometry.buttonSize, accuracy: 0.001)
    }

    func test_aListStartingUnderTheHeader_beginsBelowTheRestingDiscs() {
        let listTop: CGFloat = 220
        let inset = FloatingDiscsClearance.topInset(listTop: listTop, discs: defaultDiscs)
        let lowestDiscBottom = defaultDiscs.map(\.maxY).max() ?? 0

        XCTAssertGreaterThanOrEqual(listTop + inset, lowestDiscBottom + FloatingDiscsClearance.gap - 0.5,
                                    "la première ligne de la liste reste sous un disque")
    }

    func test_aListStartingBelowTheDiscs_reservesNothing() {
        let lowestDiscBottom = defaultDiscs.map(\.maxY).max() ?? 0
        XCTAssertEqual(FloatingDiscsClearance.topInset(listTop: lowestDiscBottom + 40, discs: defaultDiscs), 0)
    }

    func test_aDiscDroppedLowOnTheScreen_doesNotEmptyTheTopOfTheList() {
        let low = pro.discFrames(feedStorage: "v3,L,0.800000", menuStorage: "v3,R,0.850000")
        XCTAssertEqual(FloatingDiscsClearance.topInset(listTop: 220, discs: low), 0,
                       "un disque posé bas flotte sur la liste défilée : il ne vide pas son haut")
    }

    func test_noDiscs_noReserve() {
        XCTAssertEqual(FloatingDiscsClearance.topInset(listTop: 220, discs: []), 0)
    }

    // MARK: - Le haut de liste se lit AU REPOS (revue du lot, #22115)

    func test_restingListTop_firstMeasure_isKept_evenScrolled() {
        XCTAssertEqual(FloatingDiscsClearance.restingListTop(kept: nil, measured: 220.3, isAtRest: false), 220)
    }

    func test_restingListTop_ignoresTheHeaderCollapsing_whileTheListScrolls() {
        XCTAssertEqual(FloatingDiscsClearance.restingListTop(kept: 220, measured: 200, isAtRest: false), 220,
                       "l'en-tête qui se replie au défilement ne doit pas faire grossir la réserve")
    }

    func test_restingListTop_followsTheTopAtRest() {
        XCTAssertEqual(FloatingDiscsClearance.restingListTop(kept: 220, measured: 160.2, isAtRest: true), 160)
    }

    func test_restingListTop_ignoresSubPointJitter() {
        XCTAssertEqual(FloatingDiscsClearance.restingListTop(kept: 220, measured: 220.4, isAtRest: true), 220)
    }

    func test_isAtRest_onlyNearZero() {
        XCTAssertTrue(FloatingDiscsClearance.isAtRest(scrollOffset: 0))
        XCTAssertTrue(FloatingDiscsClearance.isAtRest(scrollOffset: -0.3))
        XCTAssertFalse(FloatingDiscsClearance.isAtRest(scrollOffset: -4))
        XCTAssertFalse(FloatingDiscsClearance.isAtRest(scrollOffset: 12), "tirer pour rafraîchir n'est pas le repos")
    }

    /// Recette du 2026-12-06 : le Menu (anneau TU) en haut, le Flux posé plus
    /// bas à gauche. La réserve sous le premier faisait descendre la première
    /// ligne SOUS le second, et son avatar disparaissait sous le disque.
    func test_theReserve_neverPushesTheFirstRowUnderTheNextDisc() {
        let ring = CGRect(x: 330, y: 230, width: 52, height: 52)
        let lowerDisc = CGRect(x: 20, y: 392, width: 52, height: 52)
        let listTop: CGFloat = 220
        let inset = FloatingDiscsClearance.topInset(listTop: listTop, discs: [ring, lowerDisc])
        let firstRow = CGRect(x: 0, y: listTop + inset, width: 402, height: FloatingDiscsClearance.leadZone)

        XCTAssertFalse(firstRow.intersects(ring), "la première ligne reste sous l'anneau")
        XCTAssertFalse(firstRow.intersects(lowerDisc), "la réserve a poussé la première ligne sous le disque suivant")
    }

    func test_aDiscFarBelowTheShiftedFirstRow_stillReservesNothingMore() {
        let ring = CGRect(x: 330, y: 230, width: 52, height: 52)
        let farDisc = CGRect(x: 20, y: 700, width: 52, height: 52)
        XCTAssertEqual(FloatingDiscsClearance.topInset(listTop: 220, discs: [ring, farDisc]),
                       FloatingDiscsClearance.topInset(listTop: 220, discs: [ring]))
    }

    func test_aLargerLeadZone_reservesForADiscFurtherDown() {
        let disc = CGRect(x: 20, y: 380, width: 52, height: 52)
        XCTAssertEqual(FloatingDiscsClearance.topInset(listTop: 220, discs: [disc]), 0)
        XCTAssertGreaterThan(FloatingDiscsClearance.topInset(listTop: 220, discs: [disc], leadZone: 200), 0,
                             "en grand texte, la première ligne descend : un disque plus bas la recouvre")
    }

    // MARK: - Après le défilement, les disques cèdent la place (#22115)

    func test_discsYield_whenTheListIsScrolledUnderThem() {
        XCTAssertTrue(FloatingDiscsClearance.discsYield(listIsAtRest: false, discs: defaultDiscs))
    }

    func test_discsStay_whenTheListRestsBelowThem() {
        XCTAssertFalse(FloatingDiscsClearance.discsYield(listIsAtRest: true, discs: defaultDiscs))
    }

    func test_discsYield_nothing_whenNoDiscFloatsOverTheList() {
        XCTAssertFalse(FloatingDiscsClearance.discsYield(listIsAtRest: false, discs: []))
    }

    func test_yieldSignal_holdsWhileAnyListIsAway_andReleasesWhenTheLastComesBack() {
        let signal = FloatingDiscsYield()
        let friends = UUID(), circles = UUID()

        signal.list(friends, yields: true)
        signal.list(circles, yields: true)
        signal.list(friends, yields: false)
        XCTAssertTrue(signal.isYielding)

        signal.list(circles, yields: false)
        XCTAssertFalse(signal.isYielding)
    }
}
