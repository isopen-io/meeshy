import SwiftUI

/// #8989 — la durée d'un appel se redessine ELLE-MÊME, une fois par seconde.
///
/// `CallManager.callDuration` n'est plus publié : publié à 1 Hz, il faisait
/// recalculer chaque seconde tout l'écran d'appel, la pilule flottante et
/// l'en-tête de la conversation, qui observent le gestionnaire entier. Seul ce
/// qu'enveloppe l'horloge relit la durée.
///
/// #24300 — toutes les horloges tiquent depuis la MÊME origine : montées à des instants différents, elles
/// relisaient la durée à des phases différentes, et le bandeau disait 01:58 quand l'en-tête disait 01:57.
struct CallDurationClock<Content: View>: View {
    @ViewBuilder let content: () -> Content

    var body: some View {
        TimelineView(.periodic(from: CallDurationTick.origin, by: 1)) { _ in
            content()
        }
    }
}

/// L'origine commune des horloges d'appel (#24300), et de toute durée d'appel qui se redessine à la seconde.
enum CallDurationTick {
    static let origin = Date(timeIntervalSinceReferenceDate: 0)
}
