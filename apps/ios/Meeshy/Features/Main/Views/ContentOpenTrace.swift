import Foundation
import QuartzCore
import MeeshyUI
import os

/// Les intervalles `Post.open` et `Story.open` (#24213) : du lien jusqu'à l'image où le post ou la première
/// slide est à l'écran. Le contenu montré se commite puis s'affiche à la vsync suivante : c'est elle qui ferme
/// l'intervalle. Une ouverture suivie par genre ; un second lien remet l'horloge à zéro. Lisible dans
/// Instruments (Points of Interest) et dans le journal (`perf:ios.post.open durationMs=`).
@MainActor
final class ContentOpenTrace {
    /// Chaque action se mesure sous son nom (#24392) : le seuil est de 300 ms du toucher à l'image où elle est
    /// visible, pour un post et une story comme pour un profil, la carte ou le panneau d'ajout (galerie, stickers).
    enum Kind: String, CaseIterable {
        case post, story, profile, map, panel

        var signpostName: StaticString {
            switch self {
            case .post: "Post.open"
            case .story: "Story.open"
            case .profile: "Profile.open"
            case .map: "Map.open"
            case .panel: "Panel.open"
            }
        }
    }

    static let shared = ContentOpenTrace(
        now: { CACurrentMediaTime() },
        nextFrame: { OneShotFrame.run($0) },
        report: { kind, milliseconds in
            Logger.ui.notice("perf:ios.\(kind.rawValue, privacy: .public).open durationMs=\(milliseconds, privacy: .public)")
        }
    )

    private static let signposter = OSSignposter(subsystem: "me.meeshy.app", category: .pointsOfInterest)

    private struct Pending {
        let generation: Int
        let startedAt: CFTimeInterval
        let interval: OSSignpostIntervalState
        var awaitsFrame = false
    }

    private let now: () -> CFTimeInterval
    private let nextFrame: (@escaping @MainActor () -> Void) -> Void
    private let report: (Kind, Int) -> Void
    private var pending: [Kind: Pending] = [:]
    private var generation = 0

    init(
        now: @escaping () -> CFTimeInterval,
        nextFrame: @escaping (@escaping @MainActor () -> Void) -> Void,
        report: @escaping (Kind, Int) -> Void
    ) {
        self.now = now
        self.nextFrame = nextFrame
        self.report = report
    }

    nonisolated deinit {}

    func noteLink(_ kind: Kind) {
        if let previous = pending[kind] { Self.signposter.endInterval(kind.signpostName, previous.interval) }
        generation += 1
        pending[kind] = Pending(generation: generation, startedAt: now(), interval: Self.signposter.beginInterval(kind.signpostName))
    }

    func noteShown(_ kind: Kind) {
        guard var opening = pending[kind], !opening.awaitsFrame else { return }
        opening.awaitsFrame = true
        pending[kind] = opening
        let generation = opening.generation
        nextFrame { [weak self] in self?.closeOnFrame(kind, generation: generation) }
    }

    /// Le temps écoulé depuis le lien de l'ouverture en cours, `nil` sans ouverture suivie.
    func elapsedMilliseconds(_ kind: Kind) -> Int? {
        pending[kind].map { Int(((now() - $0.startedAt) * 1000).rounded()) }
    }

    /// Une étape de l'ouverture en cours, datée depuis son lien, dans le journal (`perf:ios.post.stage`).
    func noteStage(_ kind: Kind, _ stage: String) {
        guard let elapsed = elapsedMilliseconds(kind) else { return }
        Logger.ui.notice("perf:ios.\(kind.rawValue, privacy: .public).stage \(stage, privacy: .public) atMs=\(elapsed, privacy: .public)")
    }

    private func closeOnFrame(_ kind: Kind, generation: Int) {
        guard let opening = pending[kind], opening.generation == generation else { return }
        Self.signposter.endInterval(kind.signpostName, opening.interval)
        pending[kind] = nil
        report(kind, Int(((now() - opening.startedAt) * 1000).rounded()))
    }
}

extension ContentOpenTrace {
    /// Une étape de l'ouverture du post en cours (#24213) : cache, réseau, datés depuis le lien.
    static func postStage(_ stage: String) {
        shared.noteStage(.post, stage)
    }

    /// La première image d'une story : la trace de navigation des stories, puis l'horloge d'ouverture (#24213).
    static func storyFirstFrame(storyId: String) {
        StoryNavigationTrace.shared?.firstFrame(storyId: storyId)
        shared.noteShown(.story)
    }
}
