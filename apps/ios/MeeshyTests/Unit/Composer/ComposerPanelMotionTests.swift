import SwiftUI
import XCTest
@testable import Meeshy

/// **Passé 10 % de course, le panneau va seul au bout, dans les deux sens** (#26178).
@MainActor
final class ComposerPanelMotionTests: XCTestCase {
    private typealias Law = ComposerPanelFormLaw

    /// iPhone 17 Pro : fenêtre 874, en-tête de la conversation à 128, barre de 60.
    private let detents = ComposerPanelDetents.forComposer(
        lastKeyboardHeight: 336, contentFloor: 324, windowHeight: 874, safeAreaTop: 62, safeAreaBottom: 34,
        measuredChrome: 60, offersGallery: true, hostZone: 742)

    private let tenPercent: CGFloat = 87.4

    /// Le panneau d'un hôte : ce que la barre tient, sans la barre.
    @MainActor
    private final class Host {
        nonisolated deinit {}
        var detent: ComposerPanelDetent
        var closed = 0
        let drag = ComposerPanelDrag()
        init(_ detent: ComposerPanelDetent) { self.detent = detent }
    }

    private func motion(_ host: Host, library: ComposerInlineLibrary? = nil) -> ComposerPanelMotion {
        ComposerPanelMotion(
            stage: ComposerPanelStage(
                drag: host.drag, detent: Binding(get: { host.detent }, set: { host.detent = $0 }), detents: detents,
                grown: ComposerGrownTab(title: "", becomesLibrary: library != nil), source: library, selection: [],
                reduceMotion: true),
            cover: nil, onClose: { host.closed += 1 })
    }

    private func height(_ host: Host) -> CGFloat { host.drag.track.height(from: host.detent, in: detents) }

    // MARK: - La loi

    func test_launch_up_tenPercentPastThreeQuarters_goesWhole() {
        let start = 874 * 0.75 - 60
        XCTAssertNil(Law.launch(height: start + tenPercent - 1, from: .medium, resting: 437, in: detents))
        XCTAssertEqual(Law.launch(height: start + tenPercent + 1, from: .medium, resting: 437, in: detents), .whole)
    }

    func test_launch_up_restingHigher_countsFromThere_andStaysReachable() {
        let resting = detents.height(.large)
        XCTAssertNil(Law.launch(height: resting, from: .large, resting: resting, in: detents), "au repos, rien ne part")
        XCTAssertNil(Law.launch(height: resting + 20, from: .large, resting: resting, in: detents))
        XCTAssertEqual(Law.launch(height: detents.ceiling, from: .large, resting: resting, in: detents), .whole)
    }

    func test_launch_down_tenPercentFromTheTop_goesBackToTheAttachment() {
        let top = detents.ceiling
        XCTAssertNil(Law.launch(height: top - tenPercent + 1, from: .whole, resting: top, in: detents))
        XCTAssertEqual(Law.launch(height: top - tenPercent - 1, from: .whole, resting: top, in: detents), .attachment)
    }

    func test_warmsUp_beforeTheLaunch_notAtRest() {
        XCTAssertFalse(Law.warmsUp(height: 336, resting: 336, in: detents))
        XCTAssertTrue(Law.warmsUp(height: 874 * 0.75 - 80, resting: 437, in: detents))
    }

    func test_step_voiceOver_goesWhole_andBackToTheShapeBeforeIt() {
        XCTAssertEqual(Law.step(from: .compact, origin: .medium, up: true, in: detents), .medium)
        XCTAssertEqual(Law.step(from: .medium, origin: .medium, up: true, in: detents), .whole)
        XCTAssertEqual(Law.step(from: .whole, origin: .medium, up: false, in: detents), .medium)
    }

    // MARK: - Le geste

    func test_follow_underTheThreshold_theFingerCarriesThePanel_andItStaysThere() {
        let host = Host(.medium)
        motion(host).follow(-53)
        XCTAssertEqual(height(host), 437 + 53)
        motion(host).release(-53)
        XCTAssertEqual(height(host), 437 + 53)
        XCTAssertNotEqual(host.detent, .whole)
    }

    func test_follow_pastTheThreshold_goesWhole_fingerStillDown_thenIgnoresIt() {
        let host = Host(.medium)
        motion(host).follow(-260)
        XCTAssertEqual(host.detent, .whole)
        XCTAssertEqual(height(host), detents.ceiling)
        motion(host).follow(-40)
        motion(host).release(300)
        XCTAssertEqual(host.detent, .whole, "le doigt n'agit plus jusqu'au prochain toucher")
        XCTAssertEqual(height(host), detents.ceiling)
    }

    /// Faire défiler vers le haut : 10 % depuis la hauteur où le panneau repose, sans attendre les trois quarts.
    func test_scroll_up_tenPercentFromAnyRestingHeight_goesWhole() {
        for resting in [ComposerPanelDetent.compact, .medium, .large] {
            let host = Host(resting)
            let before = height(host)
            motion(host).follow(-60, scrolling: true)
            XCTAssertEqual(host.detent, resting, "\(resting) : sous 10 %, rien n'est lancé")
            motion(host).cancel()
            XCTAssertEqual(height(host), before, "\(resting) : relâché avant, il revient d'où il part")
            motion(host).follow(-tenPercent - 1, scrolling: true)
            XCTAssertEqual(host.detent, .whole, "\(resting)")
        }
    }

    func test_scroll_down_fromWhole_tenPercent_goesBackToTheAttachment() {
        let host = Host(.medium)
        motion(host).take(.whole)
        motion(host).follow(60, scrolling: true)
        XCTAssertEqual(host.detent, .whole)
        motion(host).follow(tenPercent + 1, scrolling: true)
        XCTAssertEqual(host.detent, .medium)
    }

    /// Un seul geste ne fait qu'un aller ; le toucher suivant retrouve la main et ramène à la hauteur d'avant.
    func test_nextTouch_down_returnsToTheHeightBeforeTheRise() async {
        let host = Host(.medium)
        motion(host).follow(-53)
        motion(host).release(-53)
        motion(host).follow(-240)
        XCTAssertEqual(host.detent, .whole)
        motion(host).release(-240)
        motion(host).cancel()
        await Task.yield()
        motion(host).follow(60)
        XCTAssertEqual(host.detent, .whole)
        motion(host).follow(120)
        XCTAssertNotEqual(host.detent, .whole)
        XCTAssertEqual(height(host), 437 + 53)
    }

    func test_release_whole_underTheThreshold_goesBackToWhole() {
        let host = Host(.whole)
        motion(host).follow(60)
        XCTAssertEqual(height(host), detents.ceiling - 60)
        motion(host).release(60)
        XCTAssertEqual(host.detent, .whole)
        XCTAssertEqual(height(host), detents.ceiling)
        XCTAssertEqual(host.closed, 0)
    }

    func test_release_atTheBottom_closes() {
        let host = Host(.medium)
        motion(host).follow(380)
        motion(host).release(380)
        XCTAssertEqual(host.closed, 1)
    }

    func test_cancel_byTheSystem_givesTheHeightBack() {
        let host = Host(.medium)
        motion(host).follow(-53)
        motion(host).cancel()
        XCTAssertEqual(height(host), 437)
    }

    // MARK: - La photothèque suit la forme

    func test_library_showsAndLeavesWithTheForm_neverHalfway() {
        let host = Host(.medium)
        let library = ComposerInlineLibrary().serving(limit: 10, receive: { _ in })
        motion(host, library: library).follow(-200)
        XCTAssertFalse(host.drag.library.isShown)
        XCTAssertTrue(host.drag.library.isMounted, "prête avant de paraître")
        motion(host, library: library).follow(-260)
        XCTAssertTrue(host.drag.library.isShown)
        motion(host, library: library).take(.attachment)
        XCTAssertFalse(host.drag.library.isShown)
        XCTAssertEqual(host.detent, .medium)
    }

    func test_otherTabs_growWithoutTheLibrary() {
        let host = Host(.medium)
        motion(host).follow(-260)
        XCTAssertEqual(host.detent, .whole)
        XCTAssertFalse(host.drag.library.isShown)
    }
}
