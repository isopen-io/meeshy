import MeeshyUI
import SwiftUI

/// La scène d'avant et d'après l'appel : la sonnerie devient l'écran de fin par un morphe (l'avatar partage sa
/// géométrie), le reste en fondu (#24274).
enum CallStageMorph {
    enum Phase: Equatable, Sendable {
        case idle, ringing, connecting, live, ended
    }

    static let avatar = "call.stage.avatar"

    /// Ce qui quitte la scène hors du morphe (la barre du haut, la vue de sonnerie) : un fondu de la recette du kit.
    static func fade(reduce: Bool) -> AnyTransition {
        .opacity.animation(MeeshyMotion.animation(.morph, reduce: reduce))
    }

    static func phase(_ state: CallState) -> Phase {
        switch state {
        case .idle: return .idle
        case .ringing, .offering: return .ringing
        case .connecting: return .connecting
        case .connected, .reconnecting: return .live
        case .ended: return .ended
        }
    }
}
