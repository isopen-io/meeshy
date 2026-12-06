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
}
