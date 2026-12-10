import XCTest
import SwiftUI
@testable import Meeshy

/// La bannière d'appel (#23183) se monte vraiment, et elle est « plus grande que d'habitude » :
/// plus haute que le bandeau d'appel réduit (64 pt), assez pour porter l'aperçu et une rangée
/// de contrôles. `MEESHY_RENDER_DIR` (passée par `TEST_RUNNER_MEESHY_RENDER_DIR`) y écrit les
/// captures de recette, en clair et en très grand texte.
@MainActor
final class CallInAppBannerRenderTests: XCTestCase {

    private static let reducedPillHeight: CGFloat = 64

    private func render(
        state: CallState,
        isVideo: Bool,
        contentSize: UIContentSizeCategory = .large,
        name: String
    ) -> CGSize {
        let manager = CallManager.shared
        let saved = (manager.remoteUsername, manager.isVideoEnabled, manager.displayMode, manager.callState)
        defer {
            manager.callState = saved.3
            manager.displayMode = saved.2
            manager.isVideoEnabled = saved.1
            manager.remoteUsername = saved.0
        }
        manager.remoteUsername = "Awa Diallo"
        manager.isVideoEnabled = isVideo
        manager.displayMode = .banner
        manager.callState = state

        let controller = UIHostingController(rootView: CallInAppBannerView(callManager: manager))
        controller.view.backgroundColor = UIColor(white: 0.92, alpha: 1)
        controller.overrideUserInterfaceStyle = .light
        if #available(iOS 17.0, *) {
            controller.traitOverrides.preferredContentSizeCategory = contentSize
        }
        let frame = CGRect(x: 0, y: 0, width: 393, height: 420)
        let scene = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first
        let window = scene.map { UIWindow(windowScene: $0) } ?? UIWindow(frame: frame)
        window.frame = frame
        window.windowLevel = .alert + 10
        window.rootViewController = controller
        window.isHidden = false
        controller.view.setNeedsLayout()
        controller.view.layoutIfNeeded()
        RunLoop.main.run(until: Date().addingTimeInterval(0.6))

        let fitted = controller.sizeThatFits(in: CGSize(width: 393, height: 1000))
        if let dir = ProcessInfo.processInfo.environment["MEESHY_RENDER_DIR"] {
            let image = UIGraphicsImageRenderer(bounds: window.bounds).image { context in
                window.layer.render(in: context.cgContext)
                window.drawHierarchy(in: window.bounds, afterScreenUpdates: true)
            }
            try? image.pngData()?.write(to: URL(fileURLWithPath: dir).appendingPathComponent("\(name).png"))
        }
        window.isHidden = true
        return fitted
    }

    func test_incomingVideoBanner_isTallerThanTheReducedPill() {
        let size = render(state: .ringing(isOutgoing: false), isVideo: true, name: "banniere-entrant-video")
        XCTAssertGreaterThan(size.height, Self.reducedPillHeight * 2)
    }

    func test_incomingAudioBanner_isTallerThanTheReducedPill() {
        let size = render(state: .ringing(isOutgoing: false), isVideo: false, name: "banniere-entrant-audio")
        XCTAssertGreaterThan(size.height, Self.reducedPillHeight * 2)
    }

    func test_liveVideoBanner_isTallerThanTheReducedPill() {
        let size = render(state: .connected, isVideo: true, name: "banniere-en-cours-video")
        XCTAssertGreaterThan(size.height, Self.reducedPillHeight * 2)
    }

    func test_accessibilityTextSize_bannerGrowsInsteadOfClipping() {
        let regular = render(state: .ringing(isOutgoing: false), isVideo: true, name: "banniere-entrant-video-texte-normal")
        let large = render(
            state: .ringing(isOutgoing: false), isVideo: true,
            contentSize: .accessibilityExtraLarge, name: "banniere-entrant-video-grand-texte"
        )
        XCTAssertGreaterThanOrEqual(large.height, regular.height)
    }

    func test_bannerModeOff_rendersNothing() {
        let manager = CallManager.shared
        let saved = (manager.displayMode, manager.callState)
        defer {
            manager.callState = saved.1
            manager.displayMode = saved.0
        }
        manager.displayMode = .pip
        manager.callState = .connected
        let controller = UIHostingController(rootView: CallInAppBannerView(callManager: manager))
        let size = controller.sizeThatFits(in: CGSize(width: 393, height: 1000))
        XCTAssertLessThan(size.height, Self.reducedPillHeight)
    }
}
