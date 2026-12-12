import SwiftUI
import MeeshySDK

// MARK: - Une case de sticker vivant dans le sélecteur (#23432)

/// **Le dessin écrit ce que la bande des Instants porte**, et ce qui part est
/// ce que la case montre : la saisie, ce que l'appareil sait, et une valeur
/// d'exemple pour le reste. Une horloge part avec le fuseau de l'auteur : chez
/// le lecteur, elle donne l'heure qu'il est chez l'auteur.
struct StickerVivantCell: View {
    let vivant: StickerVivant
    let values: [StickerInstantData: String]
    let side: CGFloat
    @Environment(\.stickerVivantPick) private var pick

    var body: some View {
        let slots = vivant.slots(shown: vivant.shown(over: values),
                                 timeZoneID: TimeZone.current.identifier)
        Button {
            HapticFeedback.medium()
            pick?(vivant, slots)
        } label: {
            StickerVivantView(vivant: vivant, slots: slots, side: side)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier(StickerAccessibilityID.vivant(vivant.id))
    }
}
