import SwiftUI
import MeeshySDK
import MeeshyUI

/// La hauteur DESSINÉE d'un « Arrêter » : pleine sur la bannière et la vignette,
/// réduite dans la capsule d'enregistrement (R3.3). La cible de toucher reste de
/// 44 pt dans les deux cas.
enum CallStopButtonSize: Equatable {
    case regular
    case compact

    static let targetHeight: CGFloat = MeeshyControlSize.tapTarget

    var visibleHeight: CGFloat {
        switch self {
        case .regular: return MeeshyControlSize.tapTarget
        case .compact: return MeeshyControlSize.compact
        }
    }
}

/// #25705 — LE bouton « Arrêter » de l'appel : partage d'écran (bannière, point
/// de retour au-dessus d'un plein écran, vignette) et enregistrement. Blanc PLEIN,
/// encre rouge (planche S1.9, R3.3), jamais un verre teinté blanc.
struct CallStopButton: View {
    let caption: String
    var systemImage: String? = nil
    let accessibilityLabel: String
    var size: CallStopButtonSize = .regular
    let stop: () -> Void

    var body: some View {
        Button(action: stop) {
            face
                .foregroundStyle(MeeshyColors.errorInk)
                .lineLimit(1)
                .padding(.horizontal, size == .regular ? MeeshySpacing.md : MeeshySpacing.mdPlus)
                .frame(minHeight: size.visibleHeight)
                .background(Capsule().fill(Color.white))
                .frame(minHeight: CallStopButtonSize.targetHeight)
                .contentShape(Rectangle())
        }
        .pressable()
        .accessibilityLabel(accessibilityLabel)
    }

    @ViewBuilder
    private var face: some View {
        if let systemImage {
            Label(caption, systemImage: systemImage)
                .font(.subheadline.weight(.semibold))
        } else {
            Text(caption)
                .font(size == .regular ? .subheadline.weight(.semibold) : .footnote.weight(.bold))
        }
    }
}

extension CallStopButton {
    /// « Arrêter » le partage de MON écran.
    static func screenShare(label: String, stop: @escaping () -> Void) -> CallStopButton {
        CallStopButton(
            caption: CallScreenShareCopy.stopCaption,
            systemImage: "rectangle.on.rectangle.slash",
            accessibilityLabel: label,
            stop: stop
        )
    }
}
