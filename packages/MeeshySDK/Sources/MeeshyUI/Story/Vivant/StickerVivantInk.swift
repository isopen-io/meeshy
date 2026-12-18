import SwiftUI
import MeeshySDK

// MARK: - L'encre des stickers vivants (#23432)

/// **La lettre et les couleurs d'un sticker vivant.** La donnée fait partie du
/// DESSIN : sa taille suit celle du sticker, jamais Dynamic Type — l'image qui
/// part l'incruste à la même échelle que la case et la bulle.
enum StickerVivantInk {

    static func font(_ size: CGFloat, _ weight: Font.Weight = .bold, design: Font.Design = .rounded) -> Font {
        Font.system(size: max(size, 1), weight: weight, design: design)
    }

    /// Une couleur de dessin, en composantes : ce ne sont pas des couleurs
    /// d'interface, elles ne vont pas au thème.
    static func rgb(_ hex: UInt32, _ opacity: Double = 1) -> Color {
        Color(red: Double((hex >> 16) & 0xFF) / 255,
              green: Double((hex >> 8) & 0xFF) / 255,
              blue: Double(hex & 0xFF) / 255,
              opacity: opacity)
    }
}

/// Une ligne de texte du dessin : centrée, coupée à sa place, jamais débordante.
struct StickerVivantLine: View {
    let text: String
    let size: CGFloat
    var weight: Font.Weight = .bold
    var design: Font.Design = .rounded
    let color: Color
    var lines = 1

    var body: some View {
        Text(text)
            .font(StickerVivantInk.font(size, weight, design: design))
            .foregroundStyle(color)
            .lineLimit(lines)
            .minimumScaleFactor(0.4)
            .multilineTextAlignment(.center)
    }
}

// MARK: - Ce que le dessin lit

/// Les données reçues, lues par leur nom : une donnée absente ou vide rend `nil`.
struct StickerVivantValues: Equatable {
    let slots: [String: String]

    func callAsFunction(_ datum: StickerInstantData) -> String? {
        StickerVivant.value(datum, in: slots)
    }

    /// Les mêmes données, celle-ci réécrite : l'heure d'un dessin en direct.
    func replacing(_ datum: StickerInstantData, with value: String) -> StickerVivantValues {
        replacing([datum: value])
    }

    /// Les mêmes données, celles-ci réécrites : l'horloge d'un dessin en direct (#23810).
    func replacing(_ fresh: [StickerInstantData: String]) -> StickerVivantValues {
        let written = Dictionary(uniqueKeysWithValues: fresh.map { ($0.key.rawValue, $0.value) })
        return StickerVivantValues(slots: slots.merging(written) { _, new in new })
    }
}

/// **L'heure qu'un cadran numérique affiche**, dans le cycle du lecteur :
/// « 18:42 » à Paris, « 6:42 PM » à New York.
struct StickerVivantDigits: Equatable {
    let hours: String
    let minutes: String
    let period: String?

    static func of(_ reading: StickerVivantClock.Reading, twelveHour: Bool,
                   am: String = "AM", pm: String = "PM") -> StickerVivantDigits {
        let minutes = String(format: "%02d", reading.minute)
        guard twelveHour else {
            return StickerVivantDigits(hours: String(format: "%02d", reading.hour), minutes: minutes, period: nil)
        }
        let hour = reading.hour % 12 == 0 ? 12 : reading.hour % 12
        return StickerVivantDigits(hours: String(hour), minutes: minutes, period: reading.hour < 12 ? am : pm)
    }

    /// Le cycle horaire de la locale : 12 heures si son format court porte une marque AM/PM.
    static func usesTwelveHour(_ locale: Locale = .current) -> Bool {
        DateFormatter.dateFormat(fromTemplate: "j", options: 0, locale: locale)?.contains("a") == true
    }

    var text: String {
        [hours + ":" + minutes, period].compactMap { $0 }.joined(separator: " ")
    }
}

/// **La date d'un calendrier** : le numéro du jour en grand, le reste en petit.
/// « 11 déc. 2026 » rend « 11 » et « déc. 2026 » ; une date sans numéro reste entière.
struct StickerVivantCalendarDay: Equatable {
    let day: String?
    let rest: String

    static func of(_ date: String) -> StickerVivantCalendarDay {
        let words = date.split(whereSeparator: \.isWhitespace).map(String.init)
        guard let index = words.firstIndex(where: { Self.dayNumber($0) != nil }),
              let day = Self.dayNumber(words[index]) else {
            return StickerVivantCalendarDay(day: nil, rest: date)
        }
        let rest = words.enumerated().filter { $0.offset != index }.map(\.element).joined(separator: " ")
        return StickerVivantCalendarDay(day: day, rest: rest.trimmingCharacters(in: CharacterSet(charactersIn: ", ")))
    }

    private static func dayNumber(_ word: String) -> String? {
        let digits = word.trimmingCharacters(in: CharacterSet.decimalDigits.inverted)
        guard !digits.isEmpty, digits.count <= 2, digits.allSatisfy(\.isNumber),
              let value = Int(digits), (1...31).contains(value) else { return nil }
        return digits
    }
}

/// **Le niveau d'une pile** : le premier nombre de la valeur, borné à 0…100.
enum StickerVivantLevel {
    static func fraction(_ text: String?) -> Double? {
        guard let text else { return nil }
        let digits = text.drop(while: { !$0.isNumber }).prefix(while: \.isNumber)
        guard let value = Int(digits) else { return nil }
        return Double(min(max(value, 0), 100)) / 100
    }
}
