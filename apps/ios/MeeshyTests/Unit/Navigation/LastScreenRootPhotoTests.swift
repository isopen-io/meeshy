import XCTest
import SwiftUI
import UIKit
import MeeshySDK
@testable import Meeshy

/// #26156 — la VRAIE racine rouvre le dernier écran, sur l'appareil du
/// simulateur : `RootView` sur iPhone, `iPadRootView` sur iPad. Le titre de la
/// fenêtre dit l'écran posé ; la photo le montre.
///
/// Monter la racine démarre les services partagés de l'app : la suite ne court
/// que demandée par son nom (`MEESHY_ROOT_PHOTOS`, posé par `ios.yml`), jamais
/// au milieu des autres.
@MainActor
final class LastScreenRootPhotoTests: XCTestCase {

    private var previousUser: MeeshyUser?

    override func setUp() async throws {
        try await super.setUp()
        try XCTSkipUnless(ProcessInfo.processInfo.environment["MEESHY_ROOT_PHOTOS"] == "true", "suite lancée par son nom")
        previousUser = AuthManager.shared.currentUser
        AuthManager.shared.currentUser = MeeshyUser(id: "me-id", username: "me", displayName: "Moi")
        LastScreenKeeper.shared.clear()
    }

    override func tearDown() async throws {
        if ProcessInfo.processInfo.environment["MEESHY_ROOT_PHOTOS"] == "true" {
            LastScreenKeeper.shared.clear()
            AuthManager.shared.currentUser = previousUser
        }
        try await super.tearDown()
    }

    private var device: String { UIDevice.current.userInterfaceIdiom == .pad ? "ipad" : "iphone" }

    private func mountRoot() throws -> UIWindow {
        let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
        scene.title = nil
        let window = UIWindow(windowScene: scene)
        window.windowLevel = .normal + 1
        window.rootViewController = UIHostingController(
            rootView: AdaptiveRootView()
                .environmentObject(AuthManager.shared)
                .environmentObject(DeepLinkRouter.shared)
        )
        window.isHidden = false
        return window
    }

    private func settle(_ seconds: Double) async {
        try? await Task.sleep(for: .seconds(seconds))
    }

    private func photograph(_ window: UIWindow, _ name: String) {
        let image = UIGraphicsImageRenderer(bounds: window.bounds).image { _ in
            window.drawHierarchy(in: window.bounds, afterScreenUpdates: true)
        }
        let attachment = XCTAttachment(image: image)
        attachment.name = "\(device)-\(name)"
        attachment.lifetime = .keepAlways
        add(attachment)
    }

    private func expectTitle(_ window: UIWindow, contains expected: String) {
        let title = window.windowScene?.title ?? ""
        XCTAssertTrue(title.contains(expected), "\(device) : « \(title) » au lieu de « \(expected) »")
    }

    func test_relaunch_reopensTheConversation_whenTheRootMountsAfterTheOffer() async throws {
        let conversation = Conversation(id: "00000000000000000000c0de", identifier: "paris", type: .group, title: "Voyage Paris",
                                        lastMessageAt: Date(), createdAt: Date(), updatedAt: Date())
        LastScreenKeeper.shared.record(routes: [.conversation(conversation)], showsFeed: false)
        LastScreenKeeper.shared.offer(conversations: [conversation], isInBackground: false)

        let window = try mountRoot()
        defer { window.isHidden = true }
        await settle(3)

        photograph(window, "conversation")
        expectTitle(window, contains: "Voyage Paris")
    }

    func test_relaunch_reopensThePage_whenTheRootIsAlreadyMounted() async throws {
        LastScreenKeeper.shared.record(routes: [.settings], showsFeed: false)
        let window = try mountRoot()
        defer { window.isHidden = true }
        await settle(2)
        LastScreenKeeper.shared.offer(conversations: [], isInBackground: false)
        await settle(3)

        photograph(window, "reglages")
        expectTitle(window, contains: Route.settings.displayTitle)
    }

    func test_relaunch_reopensTheFeed() async throws {
        LastScreenKeeper.shared.record(routes: [], showsFeed: true)
        LastScreenKeeper.shared.offer(conversations: [], isInBackground: false)
        let window = try mountRoot()
        defer { window.isHidden = true }
        await settle(3)

        photograph(window, "fil")
        XCTAssertNil(LastScreenKeeper.shared.take(), "la racine a pris l'écran proposé")
    }
}
