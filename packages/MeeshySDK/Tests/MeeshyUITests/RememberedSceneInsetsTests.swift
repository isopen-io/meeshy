import XCTest
import SwiftUI
@testable import MeeshyUI

/// iPad, fenêtre détachée (#16479) : un `fullScreenCover` ne reçoit pas `\.sceneSafeAreaInsets` et se replie sur les
/// marges RETENUES par une racine. Elles étaient un seul statique global — la dernière fenêtre MESURÉE gagnait, et un
/// plein écran ouvert depuis la fenêtre principale prenait les marges de la fenêtre détachée (ou l'inverse). Les marges
/// se retiennent désormais PAR FENÊTRE, et le repli sert celles de la fenêtre où l'on agit (la fenêtre clé).
@MainActor
final class RememberedSceneInsetsTests: XCTestCase {

    private func publishingWindow(extraTop: CGFloat, extraBottom: CGFloat) -> (UIWindow, UIHostingController<some View>) {
        let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 320, height: 600))
        let host = UIHostingController(rootView: Color.clear.publishingSceneWindowSize())
        host.additionalSafeAreaInsets = UIEdgeInsets(top: extraTop, left: 0, bottom: extraBottom, right: 0)
        window.rootViewController = host
        window.isHidden = false
        window.layoutIfNeeded()
        RunLoop.main.run(until: Date().addingTimeInterval(0.2))
        return (window, host)
    }

    func test_twoWindows_eachRemembersItsOwnInsets() {
        let (main, mainHost) = publishingWindow(extraTop: 44, extraBottom: 26)
        let (detached, detachedHost) = publishingWindow(extraTop: 12, extraBottom: 4)
        defer { main.isHidden = true; detached.isHidden = true }

        let mainTruth = mainHost.view.safeAreaInsets
        let detachedTruth = detachedHost.view.safeAreaInsets
        XCTAssertNotEqual(mainTruth.top, detachedTruth.top, "précondition : deux fenêtres aux marges différentes")

        XCTAssertEqual(RememberedSceneInsets.insets(of: main)?.top ?? -1, mainTruth.top, accuracy: 0.5)
        XCTAssertEqual(RememberedSceneInsets.insets(of: main)?.bottom ?? -1, mainTruth.bottom, accuracy: 0.5)
        XCTAssertEqual(RememberedSceneInsets.insets(of: detached)?.top ?? -1, detachedTruth.top, accuracy: 0.5)
        XCTAssertEqual(RememberedSceneInsets.insets(of: detached)?.bottom ?? -1, detachedTruth.bottom, accuracy: 0.5)
    }

    /// La fenêtre détachée est mesurée EN DERNIER, mais l'utilisateur agit dans la principale : un plein écran présenté
    /// depuis elle prend SES marges, pas celles de la dernière fenêtre mesurée.
    func test_current_servesTheKeyWindowsInsets_notTheLastMeasured() {
        let (main, mainHost) = publishingWindow(extraTop: 44, extraBottom: 26)
        let (detached, detachedHost) = publishingWindow(extraTop: 12, extraBottom: 4)
        defer { main.isHidden = true; detached.isHidden = true }

        main.makeKey()
        RunLoop.main.run(until: Date().addingTimeInterval(0.05))
        XCTAssertEqual(RememberedSceneInsets.current?.top ?? -1, mainHost.view.safeAreaInsets.top, accuracy: 0.5,
                       "le repli suit la fenêtre où l'on agit")
        XCTAssertEqual(SceneWindowSize.resolveInsets(nil).top, mainHost.view.safeAreaInsets.top, accuracy: 0.5,
                       "le repli par défaut d'un plein écran lit la fenêtre clé")

        detached.makeKey()
        RunLoop.main.run(until: Date().addingTimeInterval(0.05))
        XCTAssertEqual(RememberedSceneInsets.current?.top ?? -1, detachedHost.view.safeAreaInsets.top, accuracy: 0.5,
                       "l'utilisateur passe à la fenêtre détachée : ses marges à elle")
    }

    func test_elect_prefersTheKeyWindowOfTheActiveScene() {
        struct Entry: Equatable { let name: String; let isKey: Bool; let isActive: Bool }
        let background = Entry(name: "arrière-plan", isKey: true, isActive: false)
        let acting = Entry(name: "où l'on agit", isKey: true, isActive: true)
        let other = Entry(name: "autre", isKey: false, isActive: true)

        func elect(_ entries: [Entry]) -> Entry? {
            RememberedSceneInsets.elect(entries, isKey: \.isKey, isActive: \.isActive)
        }
        XCTAssertEqual(elect([background, other, acting]), acting, "deux fenêtres clés : celle de la scène active")
        XCTAssertEqual(elect([other, background]), background, "une seule fenêtre clé : elle")
        XCTAssertNil(elect([other]), "aucune fenêtre clé : pas d'élection, le repli décide")
    }

    func test_aReleasedWindow_isForgotten() {
        weak var released: UIWindow?
        autoreleasepool {
            let (window, _) = publishingWindow(extraTop: 30, extraBottom: 10)
            released = window
            XCTAssertNotNil(RememberedSceneInsets.insets(of: window))
            window.isHidden = true
            window.rootViewController = nil
        }
        RunLoop.main.run(until: Date().addingTimeInterval(0.05))
        XCTAssertNil(released, "le registre ne retient pas la fenêtre")
    }
}
