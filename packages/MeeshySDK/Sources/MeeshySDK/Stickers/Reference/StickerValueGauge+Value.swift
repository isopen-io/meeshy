import Foundation

/// La valeur qu'un texte dit, et la fraction qu'une jauge en peint : `stickerGaugeValue` et
/// `stickerGaugeFraction` de `packages/shared/types/sticker-gauge.ts`. Les motifs sont ceux du web, lus par ICU :
/// ils s'écrivent sans `\b` ni `\d` (ICU les étend à tout Unicode, JavaScript non).
extension StickerValueGauge {

    /// La fraction que la jauge peint pour ce texte, entre `floor` et `ceil` ; `nil` quand le texte ne dit
    /// aucune valeur.
    public func fraction(for text: String) -> Double? {
        guard let value = Self.value(reading, in: text), value.isFinite else { return nil }
        let raw = log
            ? (value <= 0 ? 0 : (log10(value) - log10(min)) / (log10(max) - log10(min)))
            : (value - min) / (max - min)
        let filled = Self.clamp(raw, 0, 1)
        return Self.clamp(invert ? 1 - filled : filled, floor, ceil)
    }

    /// Le nombre que le texte dit, selon la lecture ; `nil` quand il n'en dit aucun.
    public static func value(_ reading: StickerGaugeReading, in text: String) -> Double? {
        let plain = normalized(text)
        switch reading {
        case .nombre, .pourcentage: return firstNumber(plain)
        case .fraction: return fractionValue(plain)
        case .duree: return duration(plain)
        case .heure: return clock(plain)
        case .distance: return distance(plain)
        }
    }

    private static func clamp(_ value: Double, _ low: Double, _ high: Double) -> Double {
        Swift.min(high, Swift.max(low, value))
    }

    /// Les chiffres arabes-indiens deviennent latins, le signe moins et les espaces fines deviennent ASCII.
    static func normalized(_ text: String) -> String {
        String(String.UnicodeScalarView(text.unicodeScalars.flatMap { scalar -> [Unicode.Scalar] in
            switch scalar.value {
            case 0x0660...0x0669: return Array(String(scalar.value - 0x0660).unicodeScalars)
            case 0x06F0...0x06F9: return Array(String(scalar.value - 0x06F0).unicodeScalars)
            case 0x2212, 0x2013: return ["-"]
            case 0x00A0, 0x202F, 0x2009: return [" "]
            case 0x066B: return [","]
            default: return [scalar]
            }
        }))
    }

    // MARK: - Les motifs

    private static let numberSource = #"(?:(?<![\p{L}\p{N}])-)?(?:[0-9]{1,3}(?: [0-9]{3})+(?![0-9])|[0-9]+)(?:[.,][0-9]+)?"#
    private static let numberPattern = pattern(numberSource)
    private static let fractionPattern = pattern(#"([0-9]+(?:[.,][0-9]+)?)\s*(?:/|sur|of|de|von|di|من)\s*([0-9]+(?:[.,][0-9]+)?)"#)
    private static let hoursPattern = pattern(#"([0-9]+)\s*h\s*([0-9]{1,2})?"#)
    private static let minutesSecondsPattern = pattern(#"([0-9]{1,3}):([0-9]{2})"#)
    private static let secondsPattern = pattern(#"([0-9]+(?:[.,][0-9]+)?)\s*s(?:ec)?(?![A-Za-z0-9_])"#)
    private static let minutesWordPattern = pattern("min")
    private static let distancePattern = pattern("(\(numberSource))\\s*(km|mi|m)?(?![A-Za-z0-9_])")

    private static func pattern(_ source: String) -> NSRegularExpression {
        (try? NSRegularExpression(pattern: source)) ?? LiteralRegex.unmatchable
    }

    /// Les groupes de la première correspondance : `[0]` le tout, `nil` pour un groupe qui n'a rien pris.
    private static func groups(_ regex: NSRegularExpression, in text: String) -> [String?]? {
        let whole = NSRange(text.startIndex..., in: text)
        guard let match = regex.firstMatch(in: text, range: whole) else { return nil }
        return (0..<match.numberOfRanges).map { index in
            Range(match.range(at: index), in: text).map { String(text[$0]) }
        }
    }

    private static func numberOf(_ raw: String) -> Double? {
        Double(raw.replacingOccurrences(of: " ", with: "").replacingOccurrences(of: ",", with: "."))
    }

    private static func firstNumber(_ text: String) -> Double? {
        guard let found = groups(numberPattern, in: text), let raw = found[0] else { return nil }
        return numberOf(raw)
    }

    private static func fractionValue(_ text: String) -> Double? {
        guard let found = groups(fractionPattern, in: text), let part = found[1].flatMap(numberOf),
              let whole = found[2].flatMap(numberOf), whole > 0 else { return nil }
        return part / whole
    }

    /// Une durée, en minutes : « 4 h 12 », « 12:30 » (minutes:secondes), « 25 min », « 40 s », sinon un nombre.
    private static func duration(_ text: String) -> Double? {
        if let hours = groups(hoursPattern, in: text), let h = hours[1].flatMap(Double.init) {
            return h * 60 + (hours[2].flatMap(Double.init) ?? 0)
        }
        if let clock = groups(minutesSecondsPattern, in: text), let minutes = clock[1].flatMap(Double.init),
           let seconds = clock[2].flatMap(Double.init) {
            return minutes + seconds / 60
        }
        if let seconds = groups(secondsPattern, in: text), groups(minutesWordPattern, in: text) == nil,
           let value = seconds[1].flatMap(numberOf) {
            return value / 60
        }
        return firstNumber(text)
    }

    /// Une heure du jour, en minutes depuis minuit : « 17:04 », « 17 h 04 », « 8h », « 7:53 PM » — la lecture des
    /// aiguilles d'un cadran (`StickerCatalogueInstantClock.time(in:)`), la même pour la jauge.
    private static func clock(_ text: String) -> Double? {
        StickerCatalogueInstantClock.time(in: text).map { Double($0.hours * 60 + $0.minutes) }
    }

    /// Une distance, en kilomètres : « 3,2 km », « 850 m », « 2 mi ».
    private static func distance(_ text: String) -> Double? {
        guard let found = groups(distancePattern, in: text), let value = found[1].flatMap(numberOf) else { return nil }
        switch found[2] {
        case "m"?: return value / 1000
        case "mi"?: return value * 1.609344
        default: return value
        }
    }
}
