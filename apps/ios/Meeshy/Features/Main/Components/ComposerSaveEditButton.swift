import SwiftUI
import MeeshySDK
import MeeshyUI

/// **La coche d'une édition** (#22700) : sans bouton d'envoi dans la barre
/// (décision 16), une édition gardait la seule touche Retour pour
/// s'enregistrer. La coche prend la place du sticker, à droite du champ,
/// teintée de l'accent ; éteinte au-delà de la limite (écran 8).
struct ComposerSaveEditButton: View {
    let tint: Color
    let isEnabled: Bool
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            Image(systemName: "checkmark.circle.fill")
                .font(MeeshyFont.relative(MeeshyIconSize.xxxl, weight: .semibold))
                .foregroundStyle(isEnabled ? tint : tint.opacity(0.4))
                .frame(width: 44, height: 44)
                .contentShape(Rectangle())
        }
        .buttonStyle(MeeshyGlassPressStyle())
        .disabled(!isEnabled)
        .transition(.composerTourbillon)
        .accessibilityLabel(String(localized: "composer.send.editLabel", defaultValue: "Enregistrer les modifications",
                                   bundle: .main))
        .accessibilityIdentifier("composer.saveEdit")
    }
}
