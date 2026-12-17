import SwiftUI
import MeeshyUI

/// #24309 — la forme entre la vignette et le bandeau du haut : l'image de l'autre, sur laquelle le vrai contenu du
/// bandeau (sa couleur, l'avatar, « nom · durée », micro, haut-parleur, raccrocher) apparaît à mesure que la forme s'en approche (`CallDockMorph`).
/// La vignette poussée vers le haut et le bandeau tiré vers le bas la dessinent tous deux.
struct CallDockMorphFace: View {
    let size: CGSize
    let cornerRadius: CGFloat
    let progress: CGFloat
    let callManager: CallManager

    var body: some View {
        CallParticipantVisual(width: size.width, height: size.height, cornerRadius: cornerRadius, callManager: callManager)
            .overlay {
                bandFace.opacity(CallDockMorph.bandFaceOpacity(progress: progress))
            }
            .clipShape(RoundedRectangle(cornerRadius: cornerRadius, style: .continuous))
    }

    private var bandFace: some View {
        FloatingCallPillView(callManager: callManager, isFace: true)
            .frame(width: size.width, height: size.height, alignment: .top)
            .accessibilityHidden(true)
    }
}
