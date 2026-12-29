import SwiftUI
import MeeshySDK
import MeeshyUI

/// **La cible de toucher d'un objet posé sur une scène lue** : son cadre, 44 pt
/// au moins, le rebond de l'objet, puis ce qu'il ouvre.
struct SceneObjectTapTarget: View {
    let objectId: String
    /// Le cadre où l'objet est dessiné, dans la scène.
    let frame: CGRect
    let label: String
    /// Ce que le lecteur fait AVANT d'ouvrir : suspendre la story.
    var willOpen: () -> Void = {}
    let open: () -> Void

    private static let minimumTouchSide: CGFloat = 44
    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    @Environment(\.meeshyForceReduceMotion) private var userForcedReduceMotion

    private var reduceMotion: Bool {
        MeeshyMotion.shouldReduce(system: systemReduceMotion, userForced: userForcedReduceMotion)
    }

    var body: some View {
        Button {
            willOpen()
            StorySceneObjectTap.bounceThenOpen(objectId: objectId, reduceMotion: reduceMotion, open: open)
        } label: {
            Color.clear
                .frame(width: max(frame.width, Self.minimumTouchSide),
                       height: max(frame.height, Self.minimumTouchSide))
                .contentShape(Rectangle())
        }
        .position(x: frame.midX, y: frame.midY)
        .accessibilityLabel(label)
        .accessibilityAddTraits(.isLink)
    }
}
