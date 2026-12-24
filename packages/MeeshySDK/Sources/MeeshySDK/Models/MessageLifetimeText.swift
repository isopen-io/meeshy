import Foundation

/// **Une durée de vie dans la langue du lecteur** (#26334) — miroir de
/// `formatMessageLifetime` (`packages/shared/utils/conversation-preview-strings.ts`),
/// que le web tire d'`Intl`. Une table plutôt que le formateur du système : la
/// même durée se dit pareil sous iOS 16 et 26, et un test la vérifie.
public enum MessageLifetimeText {

    /// `phrase` : la phrase de l'avis (« 7 jours »). `compact` : l'en-tête du
    /// fil et les puces de la planche (« 7 j »).
    public enum Style: Sendable {
        case phrase, compact
    }

    /// `nil` quand la durée ne se dit pas ; langue hors catalogue ⇒ français.
    public static func text(seconds: Int, language: String?, style: Style = .phrase) -> String? {
        guard let spelled = MessageLifetime.spelling(seconds: seconds) else { return nil }
        let language = ConversationPreviewLanguage(code: language)
        let text = spelled.parts.map { word($0, language, style) }.joined(separator: " ")
        return spelled.approximate ? "≈ \(text)" : text
    }

    private static func word(_ part: MessageLifetime.Part, _ language: ConversationPreviewLanguage, _ style: Style) -> String {
        if language == .ar { return arabic(part, style) }
        let compact = style == .compact ? compactWords(part.unit, language) : nil
        let words = compact ?? units(part.unit, language)
        return "\(part.value)\(space(part.unit, language))\(part.value == 1 ? words.one : words.other)"
    }

    private struct Words {
        let one: String
        let other: String
    }

    /// Les espaces du CLDR : le français garde le nombre et son unité sur la même ligne.
    private static func space(_ unit: MessageLifetime.Unit, _ language: ConversationPreviewLanguage) -> String {
        guard language == .fr else { return " " }
        return unit == .hour ? "\u{202F}" : "\u{00A0}"
    }

    private static func units(_ unit: MessageLifetime.Unit, _ language: ConversationPreviewLanguage) -> Words {
        switch (language, unit) {
        case (.en, .year): return Words(one: "year", other: "years")
        case (.en, .month): return Words(one: "month", other: "months")
        case (.en, .day): return Words(one: "day", other: "days")
        case (.en, .hour): return Words(one: "hr", other: "hr")
        case (.es, .year): return Words(one: "año", other: "años")
        case (.es, .month): return Words(one: "mes", other: "meses")
        case (.es, .day): return Words(one: "día", other: "días")
        case (.pt, .year): return Words(one: "ano", other: "anos")
        case (.pt, .month): return Words(one: "mês", other: "meses")
        case (.pt, .day): return Words(one: "dia", other: "dias")
        case (.de, .year): return Words(one: "Jahr", other: "Jahre")
        case (.de, .month): return Words(one: "Monat", other: "Monate")
        case (.de, .day): return Words(one: "Tag", other: "Tage")
        case (.de, .hour): return Words(one: "Std.", other: "Std.")
        case (.de, .minute): return Words(one: "Min.", other: "Min.")
        case (.it, .year): return Words(one: "anno", other: "anni")
        case (.it, .month): return Words(one: "mese", other: "mesi")
        case (.it, .day): return Words(one: "giorno", other: "giorni")
        case (_, .year): return Words(one: "an", other: "ans")
        case (_, .month): return Words(one: "mois", other: "mois")
        case (_, .day): return Words(one: "jour", other: "jours")
        case (_, .hour): return Words(one: "h", other: "h")
        case (_, .minute): return Words(one: "min", other: "min")
        }
    }

    private static func compactWords(_ unit: MessageLifetime.Unit, _ language: ConversationPreviewLanguage) -> Words? {
        guard unit == .day else { return nil }
        switch language {
        case .fr: return Words(one: "j", other: "j")
        case .es: return Words(one: "d", other: "d")
        case .de: return Words(one: "Tg.", other: "Tg.")
        case .en, .pt, .it, .ar: return nil
        }
    }

    // MARK: - L'arabe

    /// L'unité seule pour un, le duel pour deux, le pluriel de trois à dix, puis
    /// le singulier. La phrase abrège l'heure et la minute, comme le CLDR.
    private struct ArabicWords {
        let one: String
        let two: String
        let few: String
        let many: String
        let other: String
    }

    private static func arabic(_ part: MessageLifetime.Part, _ style: Style) -> String {
        if style == .phrase, part.unit == .hour { return "\(part.value) س" }
        if style == .phrase, part.unit == .minute { return "\(part.value) د" }
        let words = arabicWords(part.unit)
        switch part.value {
        case 1: return words.one
        case 2: return words.two
        default: break
        }
        switch part.value % 100 {
        case 3...10: return "\(part.value) \(words.few)"
        case 11...99: return "\(part.value) \(words.many)"
        default: return "\(part.value) \(words.other)"
        }
    }

    private static func arabicWords(_ unit: MessageLifetime.Unit) -> ArabicWords {
        switch unit {
        case .year: return ArabicWords(one: "سنة", two: "سنتان", few: "سنوات", many: "سنة", other: "سنة")
        case .month: return ArabicWords(one: "شهر", two: "شهران", few: "أشهر", many: "شهرًا", other: "شهر")
        case .day: return ArabicWords(one: "يوم", two: "يومان", few: "أيام", many: "يومًا", other: "يوم")
        case .hour: return ArabicWords(one: "ساعة", two: "ساعتان", few: "ساعات", many: "ساعة", other: "ساعة")
        case .minute: return ArabicWords(one: "دقيقة", two: "دقيقتان", few: "دقائق", many: "دقيقة", other: "دقيقة")
        }
    }
}
