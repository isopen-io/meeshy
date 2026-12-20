import SwiftUI
import MeeshySDK
import MeeshyUI

/// Cibles de toucher posées sur les LIENS d'une story en lecture (#25072),
/// au-dessus de l'overlay gestuel — même règle que les pastilles de lieu
/// (`StoryLocationReaderTapOverlay`) : sans elles, toucher un lien ferait
/// avancer la story.
///
/// Le lien s'ouvre par `@Environment(\.openURL)`, que la racine de l'app intercepte
/// (`InAppLinks`) : un lien Meeshy reste dans l'app, un lien web part par le
/// chemin sûr déjà en place. L'adresse est rejouée par `SceneLink.safeURL`
/// avant d'arriver ici : une story écrite avant la garde de la passerelle
/// n'ouvre ni `javascript:` ni `file:`.
struct StorySceneLinkReaderTapOverlay: View {
    let links: [StorySceneLinkFrame.Posed]
    /// Ce que le lecteur fait AVANT d'ouvrir : suspendre la story.
    let onOpen: () -> Void
    @Environment(\.openURL) private var openURL

    private static let minimumTouchSide: CGFloat = 44
    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    @Environment(\.meeshyForceReduceMotion) private var userForcedReduceMotion

    private var reduceMotion: Bool {
        MeeshyMotion.shouldReduce(system: systemReduceMotion, userForced: userForcedReduceMotion)
    }

    var body: some View {
        GeometryReader { geo in
            ForEach(links) { link in
                let frame = StorySceneLinkFrame.frame(for: link.sticker, canvasSize: geo.size)
                Button {
                    onOpen()
                    StorySceneObjectTap.bounceThenOpen(objectId: link.id, reduceMotion: reduceMotion) {
                        openURL(link.url)
                    }
                } label: {
                    Color.clear
                        .frame(width: max(frame.width, Self.minimumTouchSide),
                               height: max(frame.height, Self.minimumTouchSide))
                        .contentShape(Rectangle())
                }
                .position(x: frame.midX, y: frame.midY)
                .accessibilityLabel(Self.label(for: link))
                .accessibilityAddTraits(.isLink)
            }
        }
    }

    /// Le titre de la page s'il y en a un, sinon l'hôte : ce que la carte montre.
    static func label(for link: StorySceneLinkFrame.Posed) -> String {
        let titre = link.sticker.slots[SceneLink.titleSlot] ?? ""
        return titre.isEmpty ? SceneLink.displayHost(of: link.url) : titre
    }
}
