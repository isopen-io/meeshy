import UIKit
import XCTest
@testable import Meeshy
import MeeshySDK

/// **Une photo choisie à l'accueil se voit aussitôt** (#26812) : son emplacement
/// se marque dès le choix, le temps qu'iCloud la rende, et une image qui ne
/// s'ouvre pas le dit.
@MainActor
final class OnboardingProfileReadingTests: XCTestCase {

    private func makeModel() -> OnboardingProfileModel {
        OnboardingProfileModel(uploader: MockProfileImageUploader(), currentUser: { nil }, applyUser: { _ in })
    }

    func test_read_marksOnlyItsSlot_untilTheImageIsThere() async {
        let sut = makeModel()
        var duringTheRead: [Bool] = []

        let picked = await sut.read(.avatar) {
            duringTheRead = [sut.isBusy(.avatar), sut.isBusy(.banner)]
            return UIImage()
        }

        XCTAssertNotNil(picked)
        XCTAssertEqual(duringTheRead, [true, false])
        XCTAssertFalse(sut.isBusy(.avatar))
        XCTAssertFalse(sut.pickUnreadable)
    }

    func test_read_unreadable_saysSo_andTheNextChoiceClearsIt() async {
        let sut = makeModel()

        _ = await sut.read(.banner) { nil }
        XCTAssertTrue(sut.pickUnreadable)
        XCTAssertFalse(sut.isBusy(.banner), "l'emplacement se rechoisit")

        _ = await sut.read(.banner) { UIImage() }
        XCTAssertFalse(sut.pickUnreadable)
    }
}
