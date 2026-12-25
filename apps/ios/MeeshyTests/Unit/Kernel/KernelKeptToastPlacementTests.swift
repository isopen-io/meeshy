import XCTest
import MeeshyUI
@testable import Meeshy

/// #22979 — « Gardé dans … · Ouvrir » se pose en bas, au-dessus de la barre (planche G7).
@MainActor
final class KernelKeptToastPlacementTests: XCTestCase {

    func test_keptToasts_sitAboveTheBar_andFailuresStayOnTop() {
        let kept = KernelKeepCopy.keptToast(in: .image)
        XCTAssertEqual(kept.placement, .aboveBar)
        XCTAssertEqual(kept.actionLabel, KernelKeepCopy.open)
        XCTAssertEqual(KernelKeepCopy.keptToast(count: 3).placement, .aboveBar)
        XCTAssertEqual(KernelKeepCopy.offeringToDelete(2, after: kept).placement, .aboveBar)
        XCTAssertEqual(KernelKeepCopy.stoppedToast("Coupé").placement, .top)
        XCTAssertEqual(FeedbackToast(message: "Envoyé", type: .success).placement, .top, "les autres toasts ne bougent pas")
    }

    func test_inset_clearsTheTallestBar_andFallsBackWhenItLeaves() {
        let bars = FeedbackToastBars()
        let composer = UUID()
        XCTAssertEqual(bars.inset, FeedbackToastBars.restingInset)

        bars.report(composer, height: 52)
        XCTAssertEqual(bars.inset, FeedbackToastBars.restingInset, "une barre basse garde la place de la planche")

        bars.report(composer, height: 180)
        XCTAssertGreaterThan(bars.inset, 180, "une réponse citée ou un texte long repousse la pilule")

        bars.withdraw(composer)
        XCTAssertEqual(bars.inset, FeedbackToastBars.restingInset)
    }
}
