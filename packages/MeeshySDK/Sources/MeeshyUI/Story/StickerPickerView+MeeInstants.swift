import SwiftUI
import MeeshySDK

// MARK: - Une case d'Instant de Mee (#9069, #23116)

extension StickerPickerView {

    /// **Mee et Meo écrivent ce que la bande des Instants porte** — le message,
    /// le lieu, l'heure, la météo — ; la vignette montre ce qui partira.
    func instantCell(_ instant: MeeInstant, typed: [MeeSlot: String],
                     pick: @escaping (MeeInstant, [MeeSlot: String]) -> Void) -> some View {
        Button {
            HapticFeedback.medium()
            pick(instant, instant.sentSlots(typed))
        } label: {
            MeeInstantView(instant: instant, slots: typed, side: grid.cellSide, pixelCap: grid.stillPixelCap)
                .frame(width: grid.cellSide, height: grid.cellSide)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(instant.title)
        .accessibilityIdentifier(StickerAccessibilityID.instant(instant.id))
    }
}
