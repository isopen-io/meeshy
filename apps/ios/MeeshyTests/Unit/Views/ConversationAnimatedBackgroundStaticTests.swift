import SwiftUI
import UIKit
import XCTest
@testable import Meeshy

/// #22107 — le fond figé d'une conversation ne réévalue pas ses calques quand l'écran se redessine
/// pour une autre raison (clavier, tiroir, message reçu) : à clé égale, une seule évaluation.
@MainActor
final class ConversationAnimatedBackgroundStaticTests: XCTestCase {

    final class Counter {
        var evaluations = 0
    }

    final class Driver: ObservableObject {
        nonisolated deinit {}
        @Published var tick = 0
        @Published var accentHex = "6366F1"
    }

    /// L'écran qui porte le fond : il se redessine (`tick`) pour une raison étrangère au décor, et
    /// réécrit en passant une valeur d'environnement neuve, comme le fait l'écran de conversation.
    struct Harness: View {
        @ObservedObject var driver: Driver

        var body: some View {
            let _ = driver.tick
            ConversationAnimatedBackground(config: ConversationAnimatedBackgroundStaticTests.makeConfig(accentHex: driver.accentHex))
                .environment(\.openURL, OpenURLAction { _ in .handled })
        }
    }

    /// Une configuration NEUVE à chaque appel (tableaux et chaînes réalloués), comme celle que
    /// l'écran de conversation reconstruit à chacun de ses rendus.
    static func makeConfig(accentHex: String) -> ConversationBackgroundConfig {
        ConversationBackgroundConfig(
            conversationType: .group,
            isEncrypted: true,
            memberCount: 6,
            topLanguages: ["fr", "en", "es"].map { String($0) },
            accentHex: String(accentHex),
            secondaryHex: "818CF8",
            isDarkMode: true,
            groupEndHex: "A855F7"
        )
    }

    private func pump(_ duration: TimeInterval) {
        let deadline = Date().addingTimeInterval(duration)
        while Date() < deadline {
            RunLoop.current.run(until: Date().addingTimeInterval(0.02))
        }
    }

    private func pump(until condition: () -> Bool, bound: TimeInterval = 10) {
        let deadline = Date().addingTimeInterval(bound)
        while !condition(), Date() < deadline {
            RunLoop.current.run(until: Date().addingTimeInterval(0.02))
        }
    }

    /// Le montage de `RenderedScreen` : une fenêtre rattachée à la scène de l'app et posée à sa taille
    /// avant le premier rendu. Une `UIWindow(frame:)` sans scène se matérialise inégalement : son hôte
    /// peut passer par d'autres tailles avant la sienne, et chacune est une clé neuve pour le décor —
    /// le témoin compterait le montage, pas le fond (#22508).
    private func host(_ driver: Driver, counter: Counter) -> UIWindow {
        let probe = ConversationDecorEvaluationProbe { counter.evaluations += 1 }
        let bounds = CGRect(x: 0, y: 0, width: 402, height: 874)
        let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
        let scene = scenes.first { $0.activationState == .foregroundActive } ?? scenes.first
        let window = scene.map { UIWindow(windowScene: $0) } ?? UIWindow(frame: bounds)
        window.frame = bounds
        let controller = UIHostingController(rootView: Harness(driver: driver).environment(\.conversationDecorProbe, probe))
        window.rootViewController = controller
        window.isHidden = false
        window.makeKeyAndVisible()
        controller.view.frame = bounds
        window.setNeedsLayout()
        window.layoutIfNeeded()
        controller.view.setNeedsLayout()
        controller.view.layoutIfNeeded()
        return window
    }

    func test_staticBackground_sameKey_evaluatesTheDecorOnce() {
        XCTAssertFalse(ConversationBackgroundConfig.animationsEnabled)
        let counter = Counter()
        let driver = Driver()
        let window = host(driver, counter: counter)
        defer { window.isHidden = true; window.rootViewController = nil }

        pump { counter.evaluations >= 1 }
        pump(0.2)
        let settled = counter.evaluations
        driver.tick += 1
        pump(0.2)
        driver.tick += 1
        pump(0.2)

        XCTAssertEqual(settled, 1)
        XCTAssertEqual(counter.evaluations, settled)
    }

    func test_staticBackground_changedAccent_redrawsTheDecor() {
        let counter = Counter()
        let driver = Driver()
        let window = host(driver, counter: counter)
        defer { window.isHidden = true; window.rootViewController = nil }

        pump { counter.evaluations >= 1 }
        pump(0.2)
        let settled = counter.evaluations
        driver.accentHex = "F59E0B"
        pump { counter.evaluations > settled }

        XCTAssertGreaterThan(counter.evaluations, settled)
    }

    /// Ne compile que si les conformités sont `nonisolated` : une conformité isolée au fil
    /// principal n'est pas consultée par SwiftUI, et le décor se réévaluait à clé égale.
    nonisolated private static func sameKey(_ lhs: ConversationAnimatedBackground, _ rhs: ConversationAnimatedBackground) -> Bool {
        lhs == rhs
    }

    nonisolated private static func sameDecor(_ lhs: ConversationBackgroundDecor, _ rhs: ConversationBackgroundDecor) -> Bool {
        lhs == rhs
    }

    func test_decorKey_comparesOutsideTheMainActor() {
        let probe = ConversationDecorEvaluationProbe {}
        func decor(_ accentHex: String) -> ConversationBackgroundDecor {
            ConversationBackgroundDecor(
                config: Self.makeConfig(accentHex: accentHex),
                size: CGSize(width: 402, height: 874),
                animate: false,
                wavePhase: 0,
                orbitPhase: 0,
                groupColorPhase: false,
                probe: probe
            )
        }

        XCTAssertTrue(Self.sameKey(
            ConversationAnimatedBackground(config: Self.makeConfig(accentHex: "6366F1")),
            ConversationAnimatedBackground(config: Self.makeConfig(accentHex: "6366F1"))
        ))
        XCTAssertTrue(Self.sameDecor(decor("6366F1"), decor("6366F1")))
        XCTAssertFalse(Self.sameDecor(decor("6366F1"), decor("F59E0B")))
    }

    func test_decorKey_roundsTheGeometryToThePoint() {
        XCTAssertEqual(
            ConversationBackgroundDecor.restingSize(CGSize(width: 402.3, height: 873.6)),
            CGSize(width: 402, height: 874)
        )
    }
}
