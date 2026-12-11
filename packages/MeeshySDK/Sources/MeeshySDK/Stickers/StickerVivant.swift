import Foundation

// MARK: - Les Instants vivants (#23432)
//
// Miroir de `STICKER_VIVANTS`, `stickerVivantOf`, `stickerVivantSlots`,
// `stickerVivantClock` et `stickerVivantHands`
// (`packages/shared/types/sticker-vivant.ts`), gardé par
// `packages/shared/__tests__/sticker-vivant.test.ts`.

/// **Un Instant vivant** : un sticker DESSINÉ par le client, dont la donnée
/// fait partie du dessin — l'heure tient les aiguilles, le lieu est écrit sur
/// l'épingle, la batterie remplit la pile. Il remplace la plaque que #23220
/// collait sous un dessin du catalogue figé sur sa propre valeur.
///
/// Il porte au plus TROIS données. Une horloge en direct en compte une,
/// l'heure, qu'elle ne reçoit pas : elle la LIT, au fuseau de l'expéditeur,
/// tant qu'elle est à l'écran.
public enum StickerVivant: String, CaseIterable, Hashable, Identifiable, Sendable {
    case horloge
    case flip
    case reveil
    case neon
    case calendrier
    case billet
    case epingle
    case polaroid
    case meteo
    case pile
    case route
    case bulle

    public static let prefix = "vivant."
    /// L'emplacement qui porte le fuseau IANA de l'expéditeur d'une horloge en direct.
    public static let timeZoneSlot = "fuseau"
    /// Le plafond de données, l'heure lue en direct comprise.
    public static let maxData = 3
    /// La plus longue valeur qu'un emplacement accepte ; au-delà, le dessin coupe.
    public static let maxLength = 40

    struct Spec: Sendable {
        let tab: StickerInstantTab
        let data: [StickerInstantData]
        let live: Bool
        let emoji: String
    }

    private static let specs: [StickerVivant: Spec] = [
        .horloge: Spec(tab: .heure, data: [.lieu, .texte], live: true, emoji: "🕰️"),
        .flip: Spec(tab: .heure, data: [.lieu, .texte], live: true, emoji: "⏰"),
        .reveil: Spec(tab: .heure, data: [.texte, .lieu], live: true, emoji: "⏰"),
        .neon: Spec(tab: .heure, data: [.texte], live: true, emoji: "🌃"),
        .calendrier: Spec(tab: .date, data: [.date, .heure, .texte], live: false, emoji: "📅"),
        .billet: Spec(tab: .date, data: [.texte, .date, .heure], live: false, emoji: "🎟️"),
        .epingle: Spec(tab: .lieu, data: [.lieu, .date, .texte], live: false, emoji: "📍"),
        .polaroid: Spec(tab: .lieu, data: [.lieu, .texte, .date], live: false, emoji: "📸"),
        .meteo: Spec(tab: .meteo, data: [.meteo, .temperature, .lieu], live: false, emoji: "🌤️"),
        .pile: Spec(tab: .niveau, data: [.batterie, .appareil, .texte], live: false, emoji: "🔋"),
        .route: Spec(tab: .distance, data: [.distance, .lieu, .texte], live: false, emoji: "🛣️"),
        .bulle: Spec(tab: .texte, data: [.texte, .heure, .lieu], live: false, emoji: "💬"),
    ]

    private var spec: Spec {
        Self.specs[self] ?? Spec(tab: .texte, data: [.texte], live: false, emoji: "💬")
    }

    public var id: String { rawValue }
    public var tab: StickerInstantTab { spec.tab }
    /// Les données SAISIES, dans l'ordre du dessin : la première est la plus grande.
    public var data: [StickerInstantData] { spec.data }
    /// Une horloge en direct : l'heure se lit tant que le sticker est visible.
    public var isLive: Bool { spec.live }
    /// Le repli d'un lecteur qui ne dessine pas cet Instant.
    public var emoji: String { spec.emoji }
    public var templateId: String { Self.prefix + rawValue }

    /// Ce que la vue des Instants range : l'onglet de l'Instant, et les champs que sa bande montre.
    public var instantOffer: StickerInstantOffer {
        StickerInstantOffer(tab: tab, fields: data)
    }

    /// L'Instant vivant qu'un `templateId` reçu désigne ; `nil` pour tout autre sticker.
    public static func of(templateId: String?) -> StickerVivant? {
        guard let templateId, templateId.hasPrefix(prefix) else { return nil }
        return StickerVivant(rawValue: String(templateId.dropFirst(prefix.count)))
    }

    /// **Ce qui PART au fil** : la valeur MONTRÉE de chaque donnée de l'Instant,
    /// coupée à `maxLength`, et le fuseau de l'expéditeur pour une horloge en
    /// direct. Une donnée vide ne part pas ; une donnée que l'Instant n'écrit pas non plus.
    public func slots(shown: [StickerInstantData: String], timeZoneID: String? = nil) -> [String: String] {
        let written: [(String, String)] = data.compactMap { datum in
            let value = Self.clipped(shown[datum] ?? "")
            return value.isEmpty ? nil : (datum.rawValue, value)
        }
        let zone = timeZoneID?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        let live: [(String, String)] = isLive && !zone.isEmpty ? [(Self.timeZoneSlot, zone)] : []
        return Dictionary(written + live, uniquingKeysWith: { first, _ in first })
    }

    /// Un sticker de message qui désigne cet Instant et porte ce qu'il écrit.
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

// MARK: - L'horloge en direct

/// **L'heure qu'une horloge en direct montre** — une fonction PURE de
/// l'instant et du fuseau : aucune ne lit l'horloge, la vue la lui passe.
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
