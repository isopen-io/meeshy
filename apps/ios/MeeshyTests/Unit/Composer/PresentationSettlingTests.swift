import XCTest
@testable import Meeshy

/// « Choisir un autre fichier » (#22103) : la porte rouverte attend que l'alerte soit PARTIE, pas seulement
/// qu'aucune transition ne soit en cours. Au moment où la porte est retenue, l'alerte est encore à l'écran,
/// immobile : SwiftUI ne commence sa fermeture qu'à la mise à jour suivante.
@MainActor
final class PresentationSettlingTests: XCTestCase {

    func test_isQuiet_whileAnAlertIsStillOnScreen_isFalse() {
        let chain = [PresentationLink(isAlert: true, isTransitioning: false)]

        XCTAssertFalse(PresentationSettling.isQuiet(chain))
    }

    func test_isQuiet_whileAPresentationMoves_isFalse() {
        let chain = [PresentationLink(isAlert: false, isTransitioning: true)]

        XCTAssertFalse(PresentationSettling.isQuiet(chain))
    }

    func test_isQuiet_underAStillSheet_isTrue() {
        let chain = [PresentationLink(isAlert: false, isTransitioning: false)]

        XCTAssertTrue(PresentationSettling.isQuiet(chain))
    }

    func test_isQuiet_withNothingPresented_isTrue() {
        XCTAssertTrue(PresentationSettling.isQuiet([]))
    }

    func test_settle_waitsFrameByFrameUntilTheScreenIsQuiet() async {
        var checks = 0

        let waited = await PresentationSettling.settle(frame: .milliseconds(1), budget: 50) {
            checks += 1
            return checks >= 4
        }

        XCTAssertEqual(checks, 4)
        XCTAssertTrue(waited)
    }

    func test_settle_givesUpAfterItsBudget() async {
        var checks = 0

        let waited = await PresentationSettling.settle(frame: .milliseconds(1), budget: 5) {
            checks += 1
            return false
        }

        XCTAssertEqual(checks, 6)
        XCTAssertFalse(waited)
    }
}
