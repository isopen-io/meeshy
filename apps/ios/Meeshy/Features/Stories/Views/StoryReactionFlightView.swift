import SwiftUI
import MeeshySDK
import MeeshyUI

/// Une réaction en vol : l'emoji quitte sa tuile agrandie et rejoint le cœur.
nonisolated struct StoryReactionFlight: Equatable, Identifiable {
    let id: UUID
    let emoji: String
    /// Cadre de départ dans `StoryScrubSpace` (tuile survolée, ou cœur pour un tap direct).
    let from: CGRect

    init(emoji: String, from: CGRect) {
        self.id = UUID()
        self.emoji = emoji
        self.from = from
    }
}

/// Rendu du vol (remplace la « big reaction » 100 pt) : position animée
/// tuile → cœur en ~0.45 s pendant que l'emoji rétrécit 1.35 → 0.5 ; à
/// l'arrivée le cœur rebondit (bounceHeart existant, via onArrived →
/// heartBouncePulse) et l'overlay s'efface ~0.3 s plus tard. Budget < 1 s.
/// Rendu dans le ZStack du canvas qui porte `StoryScrubSpace` — ses
/// coordonnées locales SONT l'espace des cadres publiés.
struct StoryReactionFlightView: View {
    let flight: StoryReactionFlight
    let target: CGRect
    let onArrived: () -> Void
    let onFinished: () -> Void

    @State private var progress: CGFloat = 0
    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    @Environment(\.meeshyForceReduceMotion) private var forcedReduceMotion
    private var reduceMotion: Bool { MeeshyMotion.shouldReduce(system: systemReduceMotion, userForced: forcedReduceMotion) }

    var body: some View {
        let schedule = StoryReactionFlightSchedule.resolve(reduce: reduceMotion)
        let from = schedule.travels ? CGPoint(x: flight.from.midX, y: flight.from.midY) : CGPoint(x: target.midX, y: target.midY)
        let to = CGPoint(x: target.midX, y: target.midY)
        Text(flight.emoji)
            .font(MeeshyFont.emoji(MeeshyFont.displaySize))
            .scaleEffect(schedule.travels ? 1.35 + (0.5 - 1.35) * progress : 0.5)
            .opacity(schedule.travels ? 1 : 1 - progress)
            .position(
                x: from.x + (to.x - from.x) * progress,
                y: from.y + (to.y - from.y) * progress
            )
            .allowsHitTesting(false)
            .accessibilityHidden(true)
            .task {
                withAnimation(MeeshyMotion.animation(.travel, reduce: reduceMotion)) { progress = 1 }
                guard await cancellableSleep(for: .milliseconds(schedule.arrivalMilliseconds)) else { return }
                onArrived()
                guard await cancellableSleep(for: .milliseconds(schedule.lingerMilliseconds)) else { return }
                onFinished()
            }
    }
}

/// **Le calendrier du vol d'une réaction** (#25565) — la durée du jeton `.travel`
/// de K26, jamais une minuterie écrite en dur. L'arrivée (le rebond du cœur)
/// tombe à la fin du voyage ; l'effacement suit après un temps de cascade.
/// Sous « Réduire les animations », l'émoji ne traverse plus l'écran : il
/// s'efface sur place, au rythme du fondu court.
nonisolated struct StoryReactionFlightSchedule: Equatable {
    let travels: Bool
    let arrivalMilliseconds: Int
    let lingerMilliseconds: Int

    static func resolve(reduce: Bool) -> StoryReactionFlightSchedule {
        StoryReactionFlightSchedule(
            travels: !reduce,
            arrivalMilliseconds: MeeshyMotionRecipe.resolve(token: .travel, reduce: reduce).effectiveDurationMilliseconds,
            lingerMilliseconds: MeeshyMotion.delayMilliseconds(index: reduce ? 0 : MeeshyMotionRecipe.cascadeMaxRank)
        )
    }
}
