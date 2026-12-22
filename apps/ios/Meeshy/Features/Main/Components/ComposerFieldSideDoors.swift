import SwiftUI
import MeeshyUI

/// **La caméra et le micro sortent du champ** (#25386, retour porteur) : deux boutons ronds de verre posés à
/// côté du champ, hors de sa capsule, au repos comme au focus : le micro à sa gauche, la caméra à sa droite (#25553). La caméra ouvre la caméra au toucher et la
/// photothèque à l'appui long ; pendant une prise, elle devient la photothèque, la caméra prendrait le micro (I5).
/// Le micro reste la porte du maintien (`ComposerRecordingHoldArea` enveloppe toute la rangée).
struct ComposerFieldSideDoors: View {
    let placement: ComposerOneLineLayout.Placement
    let recording: Bool
    let tint: Color
    let onInteraction: (() -> Void)?
    let onRecord: () -> Void
    let onCamera: (() -> Void)?
    let onLibrary: (() -> Void)?
    let side: HorizontalEdge

    @ViewBuilder
    var body: some View {
        switch side {
        case .leading: if placement.mic { ComposerMicHoldDoor(tint: tint, onStart: onRecord).meeshyPopTransition() }
        case .trailing: if placement.camera { cameraDoor.meeshyPopTransition() }
        }
    }

    @ViewBuilder
    private var cameraDoor: some View {
        if ComposerVoiceBandLaw.photoDoor(recording: recording) == .library, let library = onLibrary {
            ComposerCameraDoorButton(tint: tint, onInteraction: onInteraction, onCamera: library, onLongPress: library, symbol: "photo",
                                     label: String(localized: "composer.recording.addImage", defaultValue: "Ajouter une image", bundle: .main))
        } else if let onCamera {
            ComposerCameraDoorButton(tint: tint, onInteraction: onInteraction, onCamera: onCamera, onLongPress: onLibrary)
        }
    }
}
