import SwiftUI
import MeeshySDK
import MeeshyUI

// #24128 — ce qui se pose sur la vignette de l'appel réduit, en plus de l'image
// de l'autre : ma caméra en incrustation, l'icône d'un état anormal, l'icône du
// partage d'écran et, quand on la touche, « Arrêter le partage ». La loi qui
// décide de leur présence est `CallReducedFrame`.

/// Ma caméra, en petite incrustation au coin bas de la vignette. Décorative :
/// la vignette dit déjà à VoiceOver qui elle montre.
struct CallReducedSelfInset: View {
    let track: Any?
    let intendedFront: Bool
    let frameWidth: CGFloat

    nonisolated static let widthRatio: CGFloat = 0.34

    private var size: CGSize {
        let width = max(frameWidth * Self.widthRatio, 28)
        return CGSize(width: width, height: width * 4 / 3)
    }

    var body: some View {
        LocalCameraVideoView(track: track, intendedFront: intendedFront, contentMode: .scaleAspectFill)
            .frame(width: size.width, height: size.height)
            .clipShape(RoundedRectangle(cornerRadius: MeeshyRadius.sm, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: MeeshyRadius.sm, style: .continuous)
                    .stroke(Color.white.opacity(MeeshyOpacity.heavy), lineWidth: 1)
            )
            .padding(MeeshySpacing.xsPlus)
            .allowsHitTesting(false)
            .accessibilityHidden(true)
    }
}

/// L'icône d'un état anormal (réseau perdu, reconnexion, micro de l'autre
/// coupé) : rien d'écrit, la phrase entière pour VoiceOver.
struct CallReducedStateBadge: View {
    let icon: CallStateIcon

    var body: some View {
        Image(systemName: icon.symbol)
            .font(.caption.weight(.bold))
            .foregroundStyle(CallStateIconColor.color(icon.tone))
            .padding(MeeshySpacing.xsPlus)
            .background(Circle().fill(Color.black.opacity(MeeshyOpacity.strong)))
            .allowsHitTesting(false)
            .accessibilityLabel(icon.accessibilityLabel)
    }
}

/// L'icône du partage de MON écran : la toucher propose de l'arrêter.
struct CallReducedShareBadge: View {
    let isProposingStop: Bool
    let toggle: () -> Void

    var body: some View {
        Button(action: toggle) {
            Image(systemName: "rectangle.on.rectangle")
                .font(.footnote.weight(.bold))
                .foregroundStyle(Color.white)
                .padding(MeeshySpacing.xsPlus)
                .background(Circle().fill(MeeshyColors.error))
                .frame(width: 44, height: 44)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(CallReducedFrame.sharingLabel)
        .accessibilityHint(CallReducedFrame.stopShareLabel)
        .accessibilityAddTraits(isProposingStop ? .isSelected : [])
    }
}

/// « Arrêter le partage », proposé sous la vignette après un toucher sur
/// l'icône du partage. Le confirmer arrête le partage.
struct CallReducedStopShareButton: View {
    let stop: () -> Void

    var body: some View {
        Button {
            stop()
            HapticFeedback.light()
        } label: {
            Label(CallReducedFrame.stopShareLabel, systemImage: "rectangle.on.rectangle.slash")
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(MeeshyColors.errorInk)
                .lineLimit(1)
                .padding(.horizontal, MeeshySpacing.md)
                .frame(minHeight: 44)
                .background(Capsule().fill(Color.white))
        }
        .pressable()
        .fixedSize()
        .accessibilityLabel(CallReducedFrame.stopShareLabel)
    }
}

/// La couleur sémantique d'une icône d'état.
enum CallStateIconColor {
    static func color(_ tone: CallStateIcon.Tone) -> Color {
        switch tone {
        case .warning: return MeeshyColors.warning
        case .error: return MeeshyColors.error
        case .neutral: return Color.white.opacity(MeeshyOpacity.heavy)
        case .info: return MeeshyColors.info
        }
    }
}
