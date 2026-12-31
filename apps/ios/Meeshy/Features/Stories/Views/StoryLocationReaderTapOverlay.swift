import SwiftUI
import MeeshySDK
import MeeshyUI

/// Cibles de tap invisibles posées sur les pastilles de lieu d'une story en
/// LECTURE. Le canvas du reader est du pur CALayer sans callback d'item (la
/// chaîne d'interaction de `StoryCanvasUIView` est gatée `.edit`), et le
/// `StoryGestureOverlayView` transforme tout tap en navigation prev/next —
/// une pastille touchée faisait donc simplement avancer la story. Même règle d'empilement que les chips audio
/// (Layer 6.5) : rendu AU-DESSUS de l'overlay gestuel, le tap est consommé
/// avant d'atteindre la navigation.
///
/// Le cadre de chaque cible vient de `StoryLocationLayer.badgeFrame` — la
/// mesure EXACTE du rendu (mêmes constantes, mêmes projections
/// `CanvasGeometry`) — pour que la zone touchable coïncide avec le badge
/// dessiné. La vue doit être posée avec le MÊME cadrage que le canvas
/// (frame `canvasFitSize` + scale/offset carte), à la charge de l'appelant.
struct StoryLocationReaderTapOverlay: View {
    let locations: [StoryLocationObject]
    /// Ce que le lecteur fait AVANT d'ouvrir : suspendre la story.
    let willOpen: () -> Void
    let onTap: (SharedPlace) -> Void

    var body: some View {
        GeometryReader { geo in
            ForEach(locations, id: \.id) { location in
                SceneObjectTapTarget(objectId: location.id,
                                     frame: StoryLocationLayer.badgeFrame(for: location, canvasSize: geo.size),
                                     label: StoryLocationLayer.resolvedLabel(for: location.place),
                                     willOpen: willOpen) { onTap(location.place) }
                    .accessibilityHint(String(
                        localized: "story.location.open.hint",
                        defaultValue: "Ouvre le lieu sur la carte",
                        bundle: .main
                    ))
            }
        }
    }
}
