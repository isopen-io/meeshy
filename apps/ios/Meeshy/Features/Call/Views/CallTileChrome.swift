import SwiftUI
import MeeshyUI

// L'habillage d'une vignette d'appel, partagé par la tuile de groupe, ma
// vignette d'appel entrant et la vignette du duo établi : sa plaque de nom et
// l'ombre de sa bordure.

/// La plaque de nom d'une vignette d'appel : la tuile de groupe et ma
/// vignette d'appel entrant portent la même (vue finale, P17 et P11).
struct CallTileNameplate: View {
    let title: String
    var isMicMuted = false
    var isScreenSharing = false
    var isReconnecting = false

    var body: some View {
        HStack(spacing: MeeshySpacing.xs) {
            if isMicMuted {
                Image(systemName: "mic.slash.fill")
                    .foregroundStyle(MeeshyColors.error)
            }
            if isScreenSharing {
                Image(systemName: "rectangle.on.rectangle")
            }
            if isReconnecting {
                Image(systemName: "arrow.triangle.2.circlepath")
                    .foregroundStyle(MeeshyColors.warning)
            }
            Text(title)
                .lineLimit(1)
        }
        .font(.caption.weight(.semibold))
        .foregroundStyle(Color.white)
        .padding(.horizontal, MeeshySpacing.sm)
        .padding(.vertical, MeeshySpacing.xs)
        .callChromeGlass(in: Capsule())
    }
}

/// #17982 (P1.4, G1.2, L1.5, P16.8, S2.5, W1.18) — la plaque de ma vignette de duo : celle du groupe,
/// au pied de la vignette, hors du liseré et du badge micro coupé. Rangée par une échelle, la vignette la
/// garde à sa taille lisible (loi 11). Muette : la vignette dit déjà au lecteur d'écran qui elle montre.
struct CallSelfTileNameplate: View {
    let title: String
    let tileWidth: CGFloat
    let stowFactor: CGFloat
    let reservesBadge: Bool

    var body: some View {
        CallTileNameplate(title: title)
            .frame(maxWidth: CallSelfTilePlate.maxWidth(tileWidth: tileWidth, stowFactor: stowFactor, reservesBadge: reservesBadge))
            .fixedSize(horizontal: false, vertical: true)
            .padding(.bottom, MeeshySpacing.xsPlus)
            .scaleEffect(CallSelfTileScale.counterScaled(1, by: stowFactor), anchor: .bottom)
            .allowsHitTesting(false)
            .accessibilityHidden(true)
    }
}

/// U2.5 — la puce de verre de l'écran partagé mis à la une, en haut à gauche de la scène :
/// « Écran de X », puis le facteur de zoom (« · 2× »). Décorative : la vignette porte déjà
/// « Écran de X » à VoiceOver ; elle ne prend aucun toucher, le pincement la traverse.
struct CallScreenShareChip: View {
    let text: String

    var body: some View {
        HStack(spacing: MeeshySpacing.xs) {
            Image(systemName: "rectangle.on.rectangle")
            Text(text)
                .lineLimit(1)
        }
        .font(.caption.weight(.semibold).monospacedDigit())
        .foregroundStyle(Color.white)
        .padding(.horizontal, MeeshySpacing.smPlus)
        .padding(.vertical, MeeshySpacing.xs)
        .callChromeGlass(in: Capsule())
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }
}

/// #24304 — un petit cadre d'appel (« Vous », tuile de groupe, vignette réduite, son incrustation)
/// n'a aucun contour : une ombre portée de sa bordure le détache du fond. Une seule recette pour tous.
struct CallFrameEdgeShadow: ViewModifier {
    func body(content: Content) -> some View {
        content.shadow(color: Color.black.opacity(CallFrameEdge.shadowOpacity), radius: CallFrameEdge.shadowRadius, y: CallFrameEdge.shadowY)
    }
}

/// Loi 11 — la découpe de ma vignette du duo. Rangée par une échelle (`CallSelfTileStow`), elle
/// garde les coins d'une petite vignette : le rayon est contre-mis à l'échelle de son rangement.
struct CallSelfTileClip: ViewModifier {
    let stowFactor: CGFloat

    func body(content: Content) -> some View {
        content.clipShape(RoundedRectangle(cornerRadius: CallSelfTileScale.counterScaled(MeeshyRadius.smPlus, by: stowFactor)))
    }
}
