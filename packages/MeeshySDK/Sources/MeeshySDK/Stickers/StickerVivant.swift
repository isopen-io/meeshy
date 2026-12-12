import Foundation

// MARK: - Les stickers vivants (#23432)
//
// Miroir de `STICKER_VIVANTS`, `stickerVivantOf`, `stickerVivantWritten`,
// `stickerVivantSlots`, `stickerVivantClock` et `stickerVivantHands`
// (`packages/shared/types/sticker-vivant.ts`), gardé par
// `packages/shared/__tests__/sticker-vivant.test.ts`.

/// **Un sticker vivant EST un sticker Instant** : il écrit ses données dans son
/// dessin, au plus `StickerInstantOffer.maxData`. Ce qui le rend vivant : UNE
/// de ses données se met à jour par ÉVÉNEMENT tant que le sticker est à
/// l'écran, au lieu de rester figée sur la valeur de l'envoi.
///
/// Le premier, l'exemple, est l'HORLOGE : l'heure est sa donnée vivante, que
/// l'événement « une seconde passe » met à jour, au fuseau de l'expéditeur.
/// La donnée vivante ne voyage pas : le lecteur la LIT.
public enum StickerVivant: String, CaseIterable, Hashable, Identifiable, Sendable {
    case horloge

    public static let prefix = "vivant."
    /// L'emplacement qui porte le fuseau IANA de l'expéditeur d'une heure vivante.
    public static let timeZoneSlot = "fuseau"
    /// La plus longue valeur qu'un emplacement accepte ; au-delà, le dessin coupe.
    public static let maxLength = 40

    struct Spec: Sendable {
        let tab: StickerInstantTab
        let data: [StickerInstantData]
        let live: StickerInstantData
        let emoji: String
    }

    private var spec: Spec {
        switch self {
        case .horloge: Spec(tab: .heure, data: [.heure, .lieu, .texte], live: .heure, emoji: "🕰️")
        }
    }

    public var id: String { rawValue }
    public var tab: StickerInstantTab { spec.tab }
    /// TOUTES ses données, dans l'ordre du dessin, la vivante comprise.
    public var data: [StickerInstantData] { spec.data }
    /// La donnée qu'un événement met à jour tant que le sticker est visible.
    public var live: StickerInstantData { spec.live }
    /// Les données que l'auteur SAISIT : toutes, sauf la vivante, qu'aucune saisie ne fige.
    public var written: [StickerInstantData] { data.filter { $0 != live } }
    /// Le repli d'un lecteur qui ne dessine pas ce sticker.
    public var emoji: String { spec.emoji }
    public var templateId: String { Self.prefix + rawValue }

    /// Ce que la vue des Instants range : l'onglet, et les champs que la bande montre — jamais la donnée vivante.
    public var instantOffer: StickerInstantOffer {
        StickerInstantOffer(tab: tab, fields: written)
    }

    /// Le sticker vivant qu'un `templateId` reçu désigne ; `nil` pour tout autre sticker.
    public static func of(templateId: String?) -> StickerVivant? {
        guard let templateId, templateId.hasPrefix(prefix) else { return nil }
        return StickerVivant(rawValue: String(templateId.dropFirst(prefix.count)))
    }

    /// **Ce qui PART au fil** : la valeur MONTRÉE de chaque donnée saisie, coupée
    /// à `maxLength`, et, pour une heure vivante, le fuseau de l'expéditeur. Une
    /// donnée vide ne part pas ; la donnée vivante non plus.
    public func slots(shown: [StickerInstantData: String], timeZoneID: String? = nil) -> [String: String] {
        let typed: [(String, String)] = written.compactMap { datum in
            let value = Self.clipped(shown[datum] ?? "")
            return value.isEmpty ? nil : (datum.rawValue, value)
        }
        let zone = timeZoneID?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        let context: [(String, String)] = live == .heure && !zone.isEmpty ? [(Self.timeZoneSlot, zone)] : []
        return Dictionary(typed + context, uniquingKeysWith: { first, _ in first })
    }

    /// Un sticker de message qui désigne ce sticker et porte ce qu'il écrit.
    public func messageSticker(slots: [String: String]) -> MessageSticker {
        MessageSticker(templateId: templateId, slots: slots, emoji: emoji)
    }

    /// La valeur d'une donnée dans les emplacements reçus ; `nil` si elle n'y est pas ou est vide.
    public static func value(_ datum: StickerInstantData, in slots: [String: String]) -> String? {
        let value = slots[datum.rawValue]?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        return value.isEmpty ? nil : value
    }

    static func clipped(_ value: String) -> String {
        let trimmed = value.trimmingCharacters(in: .whitespacesAndNewlines)
        guard trimmed.count > maxLength else { return trimmed }
        let kept = String(trimmed.prefix(maxLength - 1))
        return String(kept.reversed().drop(while: \.isWhitespace).reversed()) + "…"
    }
}

// MARK: - L'heure vivante

/// **L'heure qu'une horloge vivante montre** — une fonction PURE de l'instant
/// et du fuseau : aucune ne lit l'horloge, l'événement la lui passe.
public enum StickerVivantClock {

    public struct Reading: Equatable, Sendable {
        public let hour: Int
        public let minute: Int
        public let second: Int

        public init(hour: Int, minute: Int, second: Int) {
            self.hour = hour
            self.minute = minute
            self.second = second
        }
    }

    /// Les angles des aiguilles, en degrés depuis midi.
    public struct Hands: Equatable, Sendable {
        public let hour: Double
        public let minute: Double
        public let second: Double
    }

    /// Le fuseau d'un nom IANA valide ; `nil` pour un nom absent ou inconnu (on lit alors le fuseau du lecteur).
    public static func timeZone(_ identifier: String?) -> TimeZone? {
        identifier.flatMap { TimeZone(identifier: $0.trimmingCharacters(in: .whitespacesAndNewlines)) }
    }

    public static func reading(at instant: Date, timeZoneID: String?) -> Reading {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = timeZone(timeZoneID) ?? .current
        let parts = calendar.dateComponents([.hour, .minute, .second], from: instant)
        return Reading(hour: (parts.hour ?? 0) % 24, minute: parts.minute ?? 0, second: parts.second ?? 0)
    }

    /// L'aiguille des heures avance avec les minutes, celle des minutes avec les secondes.
    public static func hands(_ reading: Reading) -> Hands {
        let minute = Double(reading.minute) + Double(reading.second) / 60
        return Hands(hour: (Double(reading.hour % 12) + minute / 60) * 30,
                     minute: minute * 6,
                     second: Double(reading.second) * 6)
    }
}
