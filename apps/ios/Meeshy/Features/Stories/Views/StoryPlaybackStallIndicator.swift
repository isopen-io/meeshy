import SwiftUI
import MeeshyUI

/// Spinner discret style Instagram affiché au CENTRE de la carte quand la
/// timeline unifiée est gelée par le stall gate (vidéo qui bufferise, audio /
/// image bg en cours de cache — R1/R2) après le chargement initial. Pas de
/// plein écran, pas de voile : le média figé reste visible, seul l'anneau du
/// contrôle de transfert du kit — le même que celui du chargement initial —
/// signale l'attente (#25565). Ton `.deep` : lisible sur un média clair.
struct StoryPlaybackStallIndicator: View {
    var body: some View {
        StoryReaderWaitingRing(label: String(localized: "story.reader.buffering",
                                             defaultValue: "Chargement de la story en cours"))
    }
}

/// **L'attente d'une story, partout la même** (#25565) : l'ouverture depuis une
/// notification, le conteneur qui cherche la story et le buffering montrent LE
/// contrôle de transfert du kit, indéterminé, sans texte à l'écran — la phrase
/// est donnée au lecteur d'écran.
struct StoryReaderWaitingRing: View {
    let label: String

    var body: some View {
        MeeshyMediaTransferControl(state: .downloading(progress: nil), isPlayable: false, size: .s48, tone: .deep)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(label)
    }
}
