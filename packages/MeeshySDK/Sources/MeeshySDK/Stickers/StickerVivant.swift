import Foundation

// MARK: - Les dessins d'Instants (#23432)
//
// Miroir de `STICKER_VIVANTS`, `stickerVivantOf`, `stickerVivantLivable`,
// `stickerVivantSlots`, `stickerLiveSlots`, `stickerLiveOf`, `stickerVivantClock`
// et `stickerVivantHands` (`packages/shared/types/sticker-vivant.ts`), gardé par
// `packages/shared/__tests__/sticker-vivant.test.ts`.

/// **Un dessin d'Instant** : il écrit ses données dans son DESSIN, au plus
/// `StickerInstantOffer.maxData` — l'heure tient les aiguilles, le lieu est
/// écrit sur l'épingle, la batterie remplit la pile.
///
/// Un dessin qui porte une donnée de l'horloge — l'heure, la date, la saison,
/// le moment de la journée (#23811) — PEUT vivre (`livable`, #23810) : c'est
/// l'EXPÉDITEUR qui décide, à l'envoi, s'il part figé ou en direct (`StickerLive`).
public enum StickerVivant: String, CaseIterable, Hashable, Identifiable, Sendable {
    case horloge
    case flip
    case reveil
    case neon
    case ciel
    case calendrier
    case billet
    case epingle
    case polaroid
    case meteo
    case pile
    case route
    case tension
    case bulle

    public static let prefix = "vivant."
    /// La plus longue valeur qu'un emplacement accepte ; au-delà, le dessin coupe.
    public static let maxLength = 40

    struct Spec: Sendable {
        let tab: StickerInstantTab
        let data: [StickerInstantData]
        let emoji: String
    }

    private var spec: Spec {
        switch self {
        case .horloge: Spec(tab: .heure, data: [.heure, .lieu, .texte], emoji: "🕰️")
        case .flip: Spec(tab: .heure, data: [.heure, .lieu, .texte], emoji: "⏰")
        case .reveil: Spec(tab: .heure, data: [.heure, .texte, .lieu], emoji: "⏰")
        case .neon: Spec(tab: .heure, data: [.heure, .texte], emoji: "🌃")
        case .ciel: Spec(tab: .heure, data: [.moment, .heure, .lieu], emoji: "🌅")
        case .calendrier: Spec(tab: .date, data: [.date, .heure, .texte], emoji: "📅")
        case .billet: Spec(tab: .date, data: [.texte, .date, .heure], emoji: "🎟️")
        case .epingle: Spec(tab: .lieu, data: [.lieu, .date, .texte], emoji: "📍")
        case .polaroid: Spec(tab: .lieu, data: [.lieu, .texte, .date], emoji: "📸")
        case .meteo: Spec(tab: .meteo, data: [.meteo, .temperature, .lieu], emoji: "🌤️")
        case .pile: Spec(tab: .niveau, data: [.batterie, .appareil, .texte], emoji: "🔋")
        case .route: Spec(tab: .distance, data: [.distance, .lieu, .texte], emoji: "🛣️")
        case .tension: Spec(tab: .niveau, data: [.tension, .texte], emoji: "🩺")
        case .bulle: Spec(tab: .texte, data: [.texte, .heure, .lieu], emoji: "💬")
        }
    }

    public var id: String { rawValue }
    public var tab: StickerInstantTab { spec.tab }
    /// Ses données, dans l'ordre du dessin.
    public var data: [StickerInstantData] { spec.data }
    /// La donnée de ce dessin qui porte le marqueur du direct, élue par la
    /// PRIORITÉ de `StickerLive.data` (l'heure d'abord) et non par l'ordre du
    /// dessin : un calendrier en direct dit `heure`, qu'un lecteur d'avant
    /// #23810 sait faire vivre ; `nil` : il part toujours figé.
    public var livable: StickerInstantData? { StickerLive.data.first { data.contains($0) } }
    /// Le repli d'un lecteur qui ne dessine pas ce sticker.
    public var emoji: String { spec.emoji }
    public var templateId: String { Self.prefix + rawValue }

    /// Ce que la vue des Instants range : l'onglet, et les champs que la bande montre.
    public var instantOffer: StickerInstantOffer {
        StickerInstantOffer(tab: tab, fields: data)
    }

    /// Le dessin qu'un `templateId` reçu désigne ; `nil` pour tout autre sticker.
    public static func of(templateId: String?) -> StickerVivant? {
        guard let templateId, templateId.hasPrefix(prefix) else { return nil }
        return StickerVivant(rawValue: String(templateId.dropFirst(prefix.count)))
    }

    /// **Ce qui PART au fil** : la valeur MONTRÉE de chaque donnée, coupée à
    /// `maxLength` — l'heure comprise, que garde un lecteur qui ne fait pas
    /// vivre —, et, si l'expéditeur l'envoie EN DIRECT (`live`) et que le dessin
    /// a une donnée qui vit, le marqueur et le fuseau. Une donnée vide ne part pas.
    public func slots(shown: [StickerInstantData: String], live: Bool = false,
                      timeZoneID: String? = nil) -> [String: String] {
        let typed: [(String, String)] = data.compactMap { datum in
            let value = Self.clipped(shown[datum] ?? "")
            return value.isEmpty ? nil : (datum.rawValue, value)
        }
        let direct = live ? livable.map { StickerLive.slots($0, timeZoneID: timeZoneID) } ?? [:] : [:]
        return Dictionary(typed, uniquingKeysWith: { first, _ in first }).merging(direct) { _, live in live }
    }

    /// Un sticker de message qui désigne ce dessin et porte ce qu'il écrit.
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

// MARK: - Le direct : un choix de l'expéditeur, pour tout Instant

/// **Un Instant parti EN DIRECT** — dessin ou Instant de Mee. L'expéditeur le
/// décide à l'envoi ; ses emplacements portent alors `vivant` (la DONNÉE qui
/// porte le marqueur, le même nom pour toutes les familles) et `fuseau`, et le
/// lecteur rafraîchit, tant que le sticker est à l'écran, TOUTES les données de
/// l'horloge que l'Instant porte (`refreshed(in:)`, #23810), au fuseau de
/// l'expéditeur. La valeur saisie part aussi : c'est ce que garde un lecteur
/// qui ne sait pas faire vivre — un lecteur d'avant #23810 ne connaît que
/// `heure`, et montre la valeur saisie d'une date ou d'une saison.
public struct StickerLive: Equatable, Sendable {
    /// L'emplacement qui dit qu'un Instant est parti en direct, et quelle donnée vit.
    public static let slot = "vivant"
    /// Les données de l'HORLOGE : le lecteur les lit au fuseau de l'expéditeur, sans serveur.
    public static let clock: [StickerInstantData] = [.heure, .date, .saison, .moment]
    /// Les données SUIVIES (#23813, #23815) : la distance et la batterie de l'expéditeur, que le lecteur lit dans
    /// le partage de position en direct de la conversation, tant qu'il dure. Sans partage, la valeur saisie reste.
    /// Seule la donnée MARQUÉE suit : un Instant envoyé avant ce suivi, ou parti en direct pour son heure, garde
    /// tout ce que l'expéditeur a écrit. Le lieu ne suit pas : c'est ce que l'expéditeur a ÉCRIT (la destination
    /// d'une route, le nom d'une épingle), jamais l'endroit où il se trouve.
    public static let followed: [StickerInstantData] = [.distance, .batterie]
    /// Les données qui PORTENT le marqueur, dans l'ordre où elles le portent : l'horloge d'abord, pour qu'un
    /// lecteur d'avant #23813 fasse vivre ce qu'il sait, puis la distance et la batterie. Une météo ne part pas
    /// en direct pour son seul lieu (#23814).
    public static let data: [StickerInstantData] = [.heure, .date, .saison, .moment, .distance, .batterie]
    /// L'emplacement qui porte le fuseau IANA de l'expéditeur d'un Instant en direct.
    public static let timeZoneSlot = "fuseau"

    /// La donnée que le lecteur rafraîchit.
    public let datum: StickerInstantData
    /// Le fuseau de l'expéditeur ; `nil`, le lecteur lit le sien.
    public let timeZoneID: String?

    public init(datum: StickerInstantData, timeZoneID: String? = nil) {
        self.datum = datum
        self.timeZoneID = timeZoneID
    }

    /// Ce qu'un Instant envoyé en direct ajoute à ses emplacements ; rien pour une donnée qui ne vit pas. Le
    /// fuseau ne suit qu'une donnée de l'horloge : une donnée suivie se lit chez l'expéditeur, pas à son heure.
    public static func slots(_ datum: StickerInstantData, timeZoneID: String?) -> [String: String] {
        guard data.contains(datum) else { return [:] }
        guard clock.contains(datum) else { return [slot: datum.rawValue] }
        let zone = timeZoneID?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        return zone.isEmpty ? [slot: datum.rawValue] : [slot: datum.rawValue, timeZoneSlot: zone]
    }

    /// Les données qu'un lecteur réécrit dans un Instant parti en direct :
    /// toutes celles de l'horloge qu'il porte, dans l'ordre de l'Instant.
    public static func refreshed(in data: [StickerInstantData]) -> [StickerInstantData] {
        data.filter { clock.contains($0) }
    }

    /// Les données qu'un lecteur lit dans le partage en direct de l'expéditeur : toutes celles qu'il suit et que
    /// l'Instant porte, dans l'ordre de l'Instant.
    public static func following(in data: [StickerInstantData]) -> [StickerInstantData] {
        data.filter { followed.contains($0) }
    }

    /// Le direct qu'un sticker reçu porte ; `nil` : il est figé, ou sa donnée vivante est inconnue de ce lecteur.
    public static func of(_ slots: [String: String]) -> StickerLive? {
        let marker = slots[slot]?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        guard let datum = data.first(where: { $0.rawValue == marker }) else { return nil }
        let zone = slots[timeZoneSlot]?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        return StickerLive(datum: datum, timeZoneID: zone.isEmpty ? nil : zone)
    }
}

// MARK: - L'heure en direct

/// **L'heure qu'une horloge montre** — une fonction PURE de l'instant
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

    /// **L'heure qu'une saisie écrit** — « 18:42 », « 18h42 », « 6:42 PM », en
    /// chiffres de n'importe quelle écriture — pour un cadran FIGÉ ; `nil` si
    /// elle n'en écrit pas. `pm` (le symbole de l'après-midi du lecteur) fait
    /// passer une heure du matin à l'après-midi ; `am` ramène 12 à minuit.
    public static func reading(parsing text: String, am: String = "AM", pm: String = "PM") -> Reading? {
        let groups = text.split(whereSeparator: { $0.wholeNumberValue == nil })
            .map { group in group.prefix(3).reduce(0) { value, digit in value * 10 + (digit.wholeNumberValue ?? 0) } }
        guard let hour = groups.first, (0...23).contains(hour) else { return nil }
        let minute = groups.count > 1 ? groups[1] : 0
        guard (0...59).contains(minute) else { return nil }
        let lowered = text.lowercased()
        let marks = { (symbols: [String]) in symbols.contains { !$0.isEmpty && lowered.contains($0.lowercased()) } }
        let afternoon = marks([pm, "pm"]) && hour < 12
        let midnight = !afternoon && marks([am, "am"]) && hour == 12
        return Reading(hour: afternoon ? hour + 12 : midnight ? 0 : hour, minute: minute, second: 0)
    }

    /// L'aiguille des heures avance avec les minutes, celle des minutes avec les secondes.
    public static func hands(_ reading: Reading) -> Hands {
        let minute = Double(reading.minute) + Double(reading.second) / 60
        return Hands(hour: (Double(reading.hour % 12) + minute / 60) * 30,
                     minute: minute * 6,
                     second: Double(reading.second) * 6)
    }
}
