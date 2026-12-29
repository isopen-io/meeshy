import SwiftUI
import MeeshySDK
import MeeshyUI

/// Les cibles de toucher qu'une scène porte en LECTURE : ses pastilles de lieu,
/// ses liens (#25072), les cartes de publication (#26806) et les mentions
/// (#26805). Elles vivent AU-DESSUS de l'overlay gestuel, sinon un toucher
/// ferait avancer la story au lieu d'ouvrir ce qu'il vise.
///
/// La vue se pose avec le cadrage EXACT du canvas visible (frame `canvasFitSize`
/// et échelle et décalage de la carte), à la charge de l'appelant : chaque
/// overlay mesure ses cibles sur la taille qu'il reçoit, comme le rendu.
struct StoryReaderSceneTapTargets: View {
    let openings: SceneOpenings
    /// La scène est-elle celle que le lecteur regarde ? Une page voisine, montée
    /// d'avance, ne compte aucune impression.
    var isOnScreen = true
    /// `false` : une vignette, dont le toucher reste à son hôte.
    var opens = true
    /// Ce que le lecteur fait AVANT d'ouvrir quoi que ce soit : suspendre la story.
    var willOpen: () -> Void = {}
    /// Toucher une pastille de lieu ouvre sa carte.
    let onPlace: (SharedPlace) -> Void
    /// Toucher une mention ouvre le profil de la personne.
    let onProfile: (ProfileSheetUser) -> Void

    /// Une scène sans rien à ouvrir ne monte rien.
    var hasTargets: Bool { !openings.isEmpty }

    var body: some View {
        ZStack {
            if opens, !openings.locations.isEmpty {
                StoryLocationReaderTapOverlay(locations: openings.locations, willOpen: willOpen, onTap: onPlace)
            }
            if !openings.cards.isEmpty {
                SceneContentCardReaderOverlay(cards: openings.cards, isOnScreen: isOnScreen, opens: opens,
                                              willOpen: willOpen)
            }
            if opens, !openings.links.isEmpty {
                StorySceneLinkReaderTapOverlay(links: openings.links, willOpen: willOpen)
            }
            if opens, !openings.mentions.isEmpty {
                SceneMentionReaderOverlay(mentions: openings.mentions, willOpen: willOpen, onProfile: onProfile)
            }
        }
    }
}

/// **Un objet actionnable d'une scène lue rebondit, PUIS ouvre** (#25176) : la carte de lieu, la position en direct,
/// l'adresse, le lien, la carte de post. La couche de l'objet rebondit dans le canvas (`StoryCanvasObjectPulse`) et
/// ce qu'il ouvre part au sommet du rebond ; sous « Réduire les animations », rien ne bouge et l'ouverture part aussitôt.
enum StorySceneObjectTap {
    @MainActor
    static func bounceThenOpen(objectId: String, reduceMotion: Bool, open: @escaping () -> Void) {
        guard !reduceMotion else { return open() }
        StoryCanvasObjectPulse.request(objectId: objectId)
        Task { @MainActor in
            guard await cancellableSleep(for: .milliseconds(Int(StoryCanvasObjectPulse.openDelay * 1000))) else { return }
            open()
        }
    }
}
