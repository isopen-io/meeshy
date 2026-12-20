import MeeshyUI
import SwiftUI

/// #25179 — l'apparition des drapeaux d'un groupe sur leur nouveau porteur :
/// un fondu sur place, tenu pour la FIN du geste, pendant que l'ancien porteur
/// efface les siens au début (`MessageGroupFlagHandoff`). Leur retrait est
/// immédiat côté SwiftUI : c'est l'image gardée sur la cellule qui s'efface.
///
/// L'identité par message tient une cellule réutilisée à l'écart : seul un
/// passage s'anime, jamais le défilement.
struct GroupFlagArrival: ViewModifier {

    let messageId: String
    let carriesFlags: Bool

    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    static var transition: AnyTransition {
        .asymmetric(insertion: .opacity, removal: .identity)
    }

    /// Réduire les animations : le fondu court du kit, sans attente.
    static func fade(reduce: Bool) -> Animation {
        let fade = MessageArrivalMotion.duration * MessageGroupFlagHandoff.fadeShare
        return reduce ? MeeshyMotion.reducedFade : .easeOut(duration: fade).delay(MessageArrivalMotion.duration - fade)
    }

    func body(content: Content) -> some View {
        content
            .animation(Self.fade(reduce: MeeshyMotion.shouldReduce(system: reduceMotion, userForced: MeeshyAccessibilityPreferences.shared.reduceMotion)), value: carriesFlags)
            .id(messageId)
    }
}
