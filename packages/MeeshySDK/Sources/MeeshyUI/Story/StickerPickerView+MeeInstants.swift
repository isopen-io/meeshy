import SwiftUI
import MeeshySDK

// MARK: - Une case d'Instant de Mee (#9069, #23116, #23432)

/// **Mee et Meo écrivent ce que la bande des Instants porte** — le message, le
/// lieu, l'heure, la météo — ; la vignette montre ce qui partira. Sous la puce
/// Vivant (`live`), le même Instant part EN DIRECT : chez le lecteur, son heure
/// avance, celle qu'il est chez l'auteur. L'heure de l'envoi part aussi, en
/// repli pour un lecteur qui ne sait pas encore la faire vivre.
struct MeeInstantCell: View {
    let instant: MeeInstant
    let typed: [MeeSlot: String]
    let side: CGFloat
    let pixelCap: Int
    let live: Bool
    @Environment(\.meeInstantPick) private var pick

    var body: some View {
        let direct = live ? instant.livable.map { StickerLive(datum: $0, timeZoneID: TimeZone.current.identifier) } : nil
        let shown = direct?.datum.meeSlot.map {
            typed.merging([$0: StickerVivantTick.text(at: Date(), timeZoneID: nil)]) { _, now in now }
        } ?? typed
        Button {
            HapticFeedback.medium()
            pick?(instant, instant.sentSlots(shown), direct)
        } label: {
            MeeInstantView(instant: instant, slots: shown, side: side, pixelCap: pixelCap, live: direct)
                .frame(width: side, height: side)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(instant.title)
        .accessibilityIdentifier(StickerAccessibilityID.instant(live ? "live.\(instant.id)" : instant.id))
    }
}
