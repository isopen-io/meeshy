import SwiftUI
import MeeshySDK
import MeeshyUI

/// **L'envoi quand le clavier n'est pas là** (#23001) : la touche Retour
/// envoie (décision 16), mais le panneau du (+) qui prend la place du clavier
/// la retire — au doigt, au clavier matériel de l'iPad (le champ n'a plus le
/// focus) et pour VoiceOver. Le bouton se pose alors à droite du champ, à la
/// place du sticker, teinté de l'accent ; éteint au-delà de la limite
/// (écran 8). Retour du clavier matériel le déclenche (action par défaut).
struct ComposerRowSendButton: View {
    let tint: Color
    let pending: Int
    let isEnabled: Bool
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            Image(systemName: "arrow.up.circle.fill")
                .font(MeeshyFont.relative(MeeshyIconSize.xxxl, weight: .semibold))
                .foregroundStyle(isEnabled ? tint : tint.opacity(0.4))
                .frame(width: 44, height: 44)
                .contentShape(Rectangle())
        }
        .buttonStyle(MeeshyGlassPressStyle())
        .disabled(!isEnabled)
        .keyboardShortcut(.defaultAction)
        .transition(.composerTourbillon)
        .accessibilityLabel(label)
        .accessibilityIdentifier(MeeshyA11yID.composerSend)
    }

    private var label: String {
        guard pending > 0 else {
            return String(localized: "composer.send.label", defaultValue: "Envoyer le message", bundle: .main)
        }
        return String(localized: "composer.addPanel.verb.send", defaultValue: "Envoyer (\(pending))", bundle: .main)
    }
}
