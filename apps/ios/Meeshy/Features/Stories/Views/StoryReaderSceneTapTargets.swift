import SwiftUI
import MeeshySDK
import MeeshyUI

/// Les cibles de toucher qu'une scène porte en LECTURE : ses pastilles de lieu
/// et ses liens (#25072). Elles vivent AU-DESSUS de l'overlay gestuel, sinon
/// un toucher ferait avancer la story au lieu d'ouvrir ce qu'il vise.
///
/// La vue se pose avec le cadrage EXACT du canvas visible (frame `canvasFitSize`
/// et échelle et décalage de la carte), à la charge de l'appelant : chaque
/// overlay mesure ses cibles sur la taille qu'il reçoit, comme le rendu.
struct StoryReaderSceneTapTargets: View {
    let locations: [StoryLocationObject]
    let links: [StorySceneLinkFrame.Posed]
    /// Toucher une pastille de lieu ouvre sa carte.
    let onPlace: (SharedPlace) -> Void
    /// Ce que le lecteur fait AVANT d'ouvrir un lien : suspendre la story.
    let onOpenLink: () -> Void

    init(effects: StoryEffects,
         onPlace: @escaping (SharedPlace) -> Void,
         onOpenLink: @escaping () -> Void) {
        self.locations = effects.locationObjects
        self.links = StorySceneLinkFrame.links(in: effects.stickerObjects ?? [])
        self.onPlace = onPlace
        self.onOpenLink = onOpenLink
    }

    /// Une scène sans lieu ni lien ne monte rien.
    var hasTargets: Bool { !locations.isEmpty || !links.isEmpty }

    var body: some View {
        ZStack {
            if !locations.isEmpty {
                StoryLocationReaderTapOverlay(locations: locations, onTap: onPlace)
            }
            if !links.isEmpty {
                StorySceneLinkReaderTapOverlay(links: links, onOpen: onOpenLink)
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
