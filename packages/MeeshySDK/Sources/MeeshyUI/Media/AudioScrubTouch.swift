import CoreGraphics
import Foundation
import SwiftUI

/// **Un doigt posé sur l'onde** (#26055) : il règle la lecture quand il GLISSE, ou quand il ne fait que passer. Tenu sans
/// bouger, il appartient à l'hôte, dont l'appui long ouvre le menu du message : ni frottement annoncé, ni saut au lever.
nonisolated struct AudioScrubTouch: Equatable, Sendable {
    /// Ce qu'un doigt parcourt avant de glisser : la tolérance d'un appui long.
    static let slop: CGFloat = 6
    /// Au-delà, un doigt immobile est tenu. Plus court que l'appui long d'une rangée (0,35 s).
    static let holdDuration: TimeInterval = 0.3

    let startedAt: Date
    private(set) var isScrubbing: Bool

    static func scrubs(_ travel: CGSize) -> Bool { hypot(travel.width, travel.height) >= slop }

    /// Le toucher après ce mouvement : une fois qu'il glisse, il glisse jusqu'au lever ; tenu sans avoir glissé, il reste
    /// à l'hôte jusqu'au lever, même s'il dérive sous le menu ouvert.
    static func following(_ touch: AudioScrubTouch?, travel: CGSize, at now: Date) -> AudioScrubTouch {
        guard let touch else { return AudioScrubTouch(startedAt: now, isScrubbing: scrubs(travel)) }
        guard !touch.isScrubbing, !touch.isHeld(at: now) else { return touch }
        return AudioScrubTouch(startedAt: touch.startedAt, isScrubbing: scrubs(travel))
    }

    private func isHeld(at now: Date) -> Bool { now.timeIntervalSince(startedAt) >= Self.holdDuration }

    /// Le doigt se lève : la lecture va-t-elle là où il était ?
    func seeks(liftedAt now: Date) -> Bool { isScrubbing || !isHeld(at: now) }
}

/// La nappe posée sur l'onde : glisser règle la lecture AU LIEU de faire défiler la liste ou de répondre par glissement, un
/// toucher va à l'endroit touché, et un doigt tenu sans bouger laisse l'appui long à l'hôte (`AudioScrubTouch`).
///
/// `@GestureState` (pas `@State`) : SwiftUI le remet à `false` même quand le geste est interrompu et que `.onEnded` ne vient
/// jamais ; un état manuel laisserait l'hôte privé de ses gestes (`MediaScrubbingPreferenceKey`).
struct AudioScrubSurface: View {
    let isRightToLeft: Bool
    @Binding var isScrubbing: Bool
    let onSeek: (Double) -> Void

    @GestureState private var isMoving = false
    @GestureState private var isTouched = false
    @State private var touch: AudioScrubTouch?

    var body: some View {
        GeometryReader { geo in
            Color.clear
                .contentShape(Rectangle())
                .highPriorityGesture(scrub(width: geo.size.width))
        }
        .preference(key: MediaScrubbingPreferenceKey.self, value: isMoving)
        .adaptiveOnChange(of: isMoving) { _, moving in isScrubbing = moving }
        .adaptiveOnChange(of: isTouched) { _, touched in if !touched { touch = nil } }
        .onDisappear { isScrubbing = false }
    }

    private func scrub(width: CGFloat) -> some Gesture {
        DragGesture(minimumDistance: 0)
            .updating($isMoving) { value, moving, _ in
                moving = AudioScrubTouch.following(touch, travel: value.translation, at: value.time).isScrubbing
            }
            .updating($isTouched) { _, touched, _ in touched = true }
            .onChanged { value in
                let current = AudioScrubTouch.following(touch, travel: value.translation, at: value.time)
                touch = current
                if current.isScrubbing { seek(value, width: width) }
            }
            .onEnded { value in
                let current = AudioScrubTouch.following(touch, travel: value.translation, at: value.time)
                touch = nil
                if current.seeks(liftedAt: value.time) { seek(value, width: width) }
            }
    }

    private func seek(_ value: DragGesture.Value, width: CGFloat) {
        onSeek(AudioProgressCapsuleGeometry.scrubFraction(locationX: value.location.x, width: width, isRightToLeft: isRightToLeft))
    }
}
