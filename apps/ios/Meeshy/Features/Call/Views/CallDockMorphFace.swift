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
        CallParticipantVisual(width: size.width, height: size.height, cornerRadius: cornerRadius, callManager: callManager,
                              rendererKey: CallReopenRenderer.key)
            .opacity(CallDockMorph.vignetteFaceOpacity(progress: progress))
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

/// #24336 — le rendu de l'autre que la vignette et l'écran d'appel se passent : rouvrir l'appel ne monte aucune vue
/// vidéo neuve, vide jusqu'à sa première image ; l'écran qui arrive reprend la vue déjà alimentée.
enum CallReopenRenderer {
    static let key = "call.reopen.peer"
}
