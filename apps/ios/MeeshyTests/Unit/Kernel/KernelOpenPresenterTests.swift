import MeeshyUI
import SwiftUI
import XCTest
@testable import Meeshy

/// Le Kernel ouvert depuis le toast passe devant la story : elle attend, au lieu de finir dessous et de le refermer (#26059).
@MainActor
final class KernelOpenPresenterTests: XCTestCase {

    private final class Refusing: UIViewController {
        override func present(_ controller: UIViewController, animated: Bool, completion: (() -> Void)? = nil) {}
    }

    private func window(_ root: UIViewController) throws -> UIWindow {
        let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
        let window = UIWindow(windowScene: scene)
        window.rootViewController = root
        window.makeKeyAndVisible()
        return window
    }

    private func wait(until condition: () -> Bool) async throws {
        for _ in 0..<100 where !condition() { try await Task.sleep(for: .milliseconds(30)) }
    }

    func test_open_holdsPlayback_untilClosed() async throws {
        let root = UIViewController(), interruption = PlaybackInterruption()
        let window = try window(root)
        defer { window.isHidden = true }
        let sut = KernelOpenPresenter(interruption: interruption, top: { root })

        sut.open { Text(verbatim: "Kernel") }
        XCTAssertTrue(interruption.isActive, "la story se fige dès que le Kernel passe devant")
        try await wait { root.presentedViewController?.viewIfLoaded?.window != nil && root.presentedViewController?.isBeingPresented == false }

        sut.close()
        try await wait { !interruption.isActive }
        XCTAssertFalse(interruption.isActive, "la story repart une fois le Kernel refermé")
    }

    /// Un glissé vers le bas ne passe pas par « Fermer ».
    func test_dismissedWithoutClose_releasesPlayback() async throws {
        let root = UIViewController(), interruption = PlaybackInterruption()
        let window = try window(root)
        defer { window.isHidden = true }
        let sut = KernelOpenPresenter(interruption: interruption, top: { root })
        sut.open { Text(verbatim: "Kernel") }
        try await wait { root.presentedViewController?.viewIfLoaded?.window != nil && root.presentedViewController?.isBeingPresented == false }

        root.dismiss(animated: false)
        try await wait { !interruption.isActive }

        XCTAssertFalse(interruption.isActive)
    }

    /// Réglages ou visionneuse ouverts par-dessus : « Fermer » emporte tout, le Kernel compris.
    func test_close_withAScreenOnTop_closesTheKernelToo() async throws {
        let root = UIViewController(), interruption = PlaybackInterruption()
        let window = try window(root)
        defer { window.isHidden = true }
        let sut = KernelOpenPresenter(interruption: interruption, top: { root })
        sut.open { Text(verbatim: "Kernel") }
        try await wait { root.presentedViewController?.viewIfLoaded?.window != nil && root.presentedViewController?.isBeingPresented == false }
        let kernel = try XCTUnwrap(root.presentedViewController), cover = UIViewController()
        kernel.present(cover, animated: false)
        try await wait { cover.viewIfLoaded?.window != nil && !cover.isBeingPresented }

        sut.close()
        try await wait { root.presentedViewController == nil && !interruption.isActive }

        XCTAssertNil(root.presentedViewController)
        XCTAssertFalse(interruption.isActive)
    }

    func test_refusedPresentation_holdsNothing() {
        let root = Refusing(), interruption = PlaybackInterruption()
        KernelOpenPresenter(interruption: interruption, top: { root }).open { Text(verbatim: "Kernel") }
        XCTAssertFalse(interruption.isActive, "rien n'est passé devant : rien ne se fige")
    }

    func test_interruption_pausesTheStory_soItsEndNeverComes() {
        XCTAssertEqual(StoryPlaybackHold.resolve(StoryPlaybackCauses(interrupted: true)), .pause)
    }
}
