import Foundation
@testable import Meeshy

/// Les fournisseurs d'un test, remis au MainActor qui seul les charge.
nonisolated struct ShareTestProviders: @unchecked Sendable {
    let values: [NSItemProvider]
}

/// Un partage reçu de bout en bout : ce que les fournisseurs ont rendu, et
/// l'écran tel qu'il est quand tout est arrivé.
@MainActor
enum ShareIntakeHarness {
    static func run(
        _ providers: ShareTestProviders, into root: URL, budget: ShareByteBudget = ShareByteBudget(limit: .max)
    ) async -> (gathered: ShareGathered, screen: ShareIncoming) {
        let intake = makeIntake(providers.values, into: root, budget: budget)
        let screen = ScreenBox(intake.opening)
        intake.start(adopt: { _, _ in }, update: { screen.incoming.apply($0) })
        await wait { intake.outcomes.count == providers.values.count }
        return (intake.gathered, screen.incoming)
    }

    static func makeIntake(
        _ providers: [NSItemProvider], into root: URL, budget: ShareByteBudget = ShareByteBudget(limit: .max),
        loadPreview: @escaping ShareIntake.LoadPreview = { $1(nil) }
    ) -> ShareIntake {
        ShareIntake(providers: providers, shareId: "share-1", mediaRoot: root, prepareMediaRoot: { shareId in
            try? FileManager.default.createDirectory(at: root.appendingPathComponent(shareId), withIntermediateDirectories: true)
            return root
        }, budget: budget, loadPreview: loadPreview)
    }

    static func wait(_ condition: @MainActor () -> Bool) async {
        for _ in 0..<2_000 where !condition() { try? await Task.sleep(nanoseconds: 10_000_000) }
    }

    private final class ScreenBox {
        nonisolated deinit {}
        var incoming: ShareIncoming
        init(_ incoming: ShareIncoming) { self.incoming = incoming }
    }
}
