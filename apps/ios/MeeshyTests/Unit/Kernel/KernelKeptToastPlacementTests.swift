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

    // MARK: - La galerie en plein écran ne laisse plus de place au-dessus d'elle (#26542)

    func test_aBarThatFillsTheScreen_sendsThePillToTheTop() {
        XCTAssertEqual(FeedbackToastBars.place(.aboveBar, inset: 180, within: 780), .aboveBar)
        XCTAssertEqual(FeedbackToastBars.place(.aboveBar, inset: 770, within: 780), .top)
        XCTAssertEqual(FeedbackToastBars.place(.top, inset: FeedbackToastBars.restingInset, within: 780), .top)
    }

    /// Sous la zone sûre et entière, comme sur un écran libre : elle se posait sur l'heure, écrasée sur une ligne.
    func test_renderedPill_underAFullScreenGallery_isWhole_andClearsTheTopEdge() throws {
        let toast = FeedbackToast(message: "3 médias gardés dans le Kernel", type: .success,
                                  actionLabel: "Supprimer 3 originaux de Photos", placement: .aboveBar)
        let free = try pillFrame(toast, barHeight: 0)
        let covered = try pillFrame(toast, barHeight: 800)
        XCTAssertGreaterThan(free.minY, 600, "sur un écran libre, elle reste en bas")
        XCTAssertEqual(covered.height, free.height, accuracy: 1)
        XCTAssertEqual(covered.minY, MeeshySpacing.xxl, accuracy: 1)
    }

    private func pillFrame(_ toast: FeedbackToast, barHeight: CGFloat) throws -> CGRect {
        let bars = FeedbackToastBars()
        bars.report(UUID(), height: barHeight)
        FeedbackToastManager.shared.showSuccess(toast, tapAction: {})
        defer { FeedbackToastManager.shared.dismiss() }
        var frame: CGRect?
        let screen = RenderedScreen(
            FeedbackToastWindowRoot(manager: .shared, bars: bars, pull: 0, forcesReduceMotion: true, onFrame: { frame = $0 }),
            size: CGSize(width: 402, height: 874), hostSafeArea: false)
        defer { screen.dismount() }
        RunLoop.main.run(until: Date().addingTimeInterval(0.5))
        return try XCTUnwrap(frame, "la pilule n'est pas montée")
    }
}
