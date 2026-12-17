import SwiftUI
import MeeshyUI

/// #24309 — la forme entre la vignette et le bandeau du haut : l'image de l'autre, sur laquelle le visage du
/// bandeau (sa couleur, « nom · durée ») apparaît à mesure que la forme s'en approche (`CallDockMorph`).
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
        ZStack(alignment: .leading) {
            TopChromeTint.call.bandColor
            CallDurationClock {
                Text(label)
                    .font(.subheadline.weight(.medium).monospacedDigit())
                    .foregroundStyle(Color.white)
                    .lineLimit(1)
                    .padding(.horizontal, MeeshySpacing.mdPlus)
            }
        }
        .accessibilityHidden(true)
    }

    private var label: String {
        CallReducedRule.label(
            title: CallReducedRule.title(givenName: nil, groupName: nil, displayName: callManager.remoteUsername),
            duration: callManager.formattedDuration,
            isConnected: callManager.callState == .connected,
            unknown: String(localized: "call.pill.unknown", defaultValue: "Inconnu", bundle: .main)
        )
    }
}
