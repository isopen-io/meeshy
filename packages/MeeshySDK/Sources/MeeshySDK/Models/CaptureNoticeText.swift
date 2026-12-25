import Foundation

/// **La phrase de l'avis de capture pour UN lecteur** (#9617) — sa langue,
/// son fuseau. Miroir de `captureNoticeText` / `captureNoticeFallbackText`
/// (`packages/shared/utils/capture-notice.ts`) : mêmes sept langues, mêmes
/// gabarits, langue hors catalogue ⇒ français, fuseau absent ou invalide ⇒ UTC.
/// L'heure dite est l'heure d'ENVOI de l'éphémère capturé : deux lecteurs de
/// fuseaux différents ne lisent pas le même jour.
public enum CaptureNoticeText {

    public static let languages = ["fr", "en", "es", "pt", "de", "it", "ar"]

    private struct Templates {
        let screenshot: String
        let recording: String
        let blockedScreenshot: String
        let blockedRecording: String
    }

    private static let templates: [String: Templates] = [
        "fr": Templates(
            screenshot: "{actor} a capturé l’éphémère du {date} à {time}",
            recording: "{actor} a enregistré l’écran pendant l’éphémère du {date} à {time}",
            blockedScreenshot: "{actor} a tenté de capturer un message à vue unique — impossible",
            blockedRecording: "{actor} a tenté d’enregistrer un message à vue unique — impossible"
        ),
        "en": Templates(
            screenshot: "{actor} took a screenshot of the disappearing message from {date} at {time}",
            recording: "{actor} recorded the screen during the disappearing message from {date} at {time}",
            blockedScreenshot: "{actor} tried to capture a view-once message — not possible",
            blockedRecording: "{actor} tried to record a view-once message — not possible"
        ),
        "es": Templates(
            screenshot: "{actor} capturó el mensaje efímero del {date} a las {time}",
            recording: "{actor} grabó la pantalla durante el mensaje efímero del {date} a las {time}",
            blockedScreenshot: "{actor} intentó capturar un mensaje de visualización única — no es posible",
            blockedRecording: "{actor} intentó grabar un mensaje de visualización única — no es posible"
        ),
        "pt": Templates(
            screenshot: "{actor} capturou a mensagem temporária de {date} às {time}",
            recording: "{actor} gravou a tela durante a mensagem temporária de {date} às {time}",
            blockedScreenshot: "{actor} tentou capturar uma mensagem de visualização única — não é possível",
            blockedRecording: "{actor} tentou gravar uma mensagem de visualização única — não é possível"
        ),
        "de": Templates(
            screenshot: "{actor} hat einen Screenshot der verschwindenden Nachricht vom {date} um {time} gemacht",
            recording: "{actor} hat den Bildschirm während der verschwindenden Nachricht vom {date} um {time} aufgezeichnet",
            blockedScreenshot: "{actor} hat versucht, eine Einmalansicht-Nachricht aufzunehmen — nicht möglich",
            blockedRecording: "{actor} hat versucht, eine Einmalansicht-Nachricht aufzuzeichnen — nicht möglich"
        ),
        "it": Templates(
            screenshot: "{actor} ha catturato il messaggio effimero del {date} alle {time}",
            recording: "{actor} ha registrato lo schermo durante il messaggio effimero del {date} alle {time}",
            blockedScreenshot: "{actor} ha tentato di catturare un messaggio a visualizzazione singola — impossibile",
            blockedRecording: "{actor} ha tentato di registrare un messaggio a visualizzazione singola — impossibile"
        ),
        "ar": Templates(
            screenshot: "التقط {actor} صورة شاشة للرسالة المؤقتة المرسلة بتاريخ {date} الساعة {time}",
            recording: "سجّل {actor} الشاشة أثناء عرض الرسالة المؤقتة المرسلة بتاريخ {date} الساعة {time}",
            blockedScreenshot: "حاول {actor} التقاط رسالة تُعرض مرة واحدة — غير ممكن",
            blockedRecording: "حاول {actor} تسجيل رسالة تُعرض مرة واحدة — غير ممكن"
        ),
    ]

    /// #18830 — le suffixe « · 3 captures · durée 1 min 05 s », miroir de
    /// `tallySuffix` dans `packages/shared/utils/capture-notice.ts`.
    private struct Tally {
        let screenshots: String
        let recordings: String
        let duration: String
        let hour: String
        let minute: String
        let second: String
    }

    private static let tallies: [String: Tally] = [
        "fr": Tally(screenshots: "{n} captures", recordings: "{n} enregistrements", duration: "durée {d}", hour: "h", minute: "min", second: "s"),
        "en": Tally(screenshots: "{n} screenshots", recordings: "{n} recordings", duration: "duration {d}", hour: "h", minute: "min", second: "s"),
        "es": Tally(screenshots: "{n} capturas", recordings: "{n} grabaciones", duration: "duración {d}", hour: "h", minute: "min", second: "s"),
        "pt": Tally(screenshots: "{n} capturas", recordings: "{n} gravações", duration: "duração {d}", hour: "h", minute: "min", second: "s"),
        "de": Tally(screenshots: "{n} Screenshots", recordings: "{n} Aufzeichnungen", duration: "Dauer {d}", hour: "h", minute: "min", second: "s"),
        "it": Tally(screenshots: "{n} catture", recordings: "{n} registrazioni", duration: "durata {d}", hour: "h", minute: "min", second: "s"),
        "ar": Tally(screenshots: "{n} لقطات", recordings: "{n} تسجيلات", duration: "المدة {d}", hour: "س", minute: "د", second: "ث"),
    ]

    /// « 42 s », « 1 min 05 s », « 1 h 02 min 05 s ».
    public static func duration(_ seconds: Int, language: String?) -> String {
        let table = tallies[normalizedLanguage(language)] ?? tallies["fr"]!
        let h = seconds / 3600, m = (seconds % 3600) / 60, s = seconds % 60
        let pad = { (value: Int) in value < 10 ? "0\(value)" : "\(value)" }
        if h > 0 { return "\(h) \(table.hour) \(pad(m)) \(table.minute) \(pad(s)) \(table.second)" }
        if m > 0 { return "\(m) \(table.minute) \(pad(s)) \(table.second)" }
        return "\(s) \(table.second)"
    }

    private static func tallySuffix(_ notice: CaptureNoticeMetadata, language: String) -> String {
        let table = tallies[language] ?? tallies["fr"]!
        let counted = notice.count > 1
            ? (notice.captureKind == .recording ? table.recordings : table.screenshots).replacingOccurrences(of: "{n}", with: "\(notice.count)")
            : nil
        let timed = notice.recordedSeconds.map { table.duration.replacingOccurrences(of: "{d}", with: duration($0, language: language)) }
        return [counted, timed].compactMap { $0 }.map { " · \($0)" }.joined()
    }

    /// Le mot qui distingue un invité sans compte d'un homonyme inscrit (audit #9617, A8).
    private static let guestWords: [String: String] = [
        "fr": "invité", "en": "guest", "es": "invitado", "pt": "convidado",
        "de": "Gast", "it": "ospite", "ar": "ضيف",
    ]

    static func guestWord(_ language: String?) -> String {
        guestWords[normalizedLanguage(language)] ?? "invité"
    }

    /// `fr-FR`, `en_US`, `PT` ⇒ la langue du catalogue ; hors catalogue ⇒ `fr`.
    public static func normalizedLanguage(_ code: String?) -> String {
        let base = (code ?? "").lowercased()
            .split(whereSeparator: { $0 == "-" || $0 == "_" })
            .first.map(String.init) ?? ""
        return languages.contains(base) ? base : "fr"
    }

    /// L'acteur tel que la phrase le nomme : un invité porte « (invité) »,
    /// un inscrit son pseudo — deux homonymes ne se confondent pas.
    public static func actorLabel(_ actor: CaptureNoticeMetadata.Actor, language: String?) -> String {
        let name = sanitizedName(actor.displayName)
        if actor.isAnonymous {
            return "\(name) (\(guestWord(language)))"
        }
        guard let username = actor.username, !username.isEmpty else { return name }
        return "\(name) (@\(sanitizedName(username)))"
    }

    /// Sans contrôle de direction ni caractère de contrôle, espaces resserrés,
    /// 64 caractères au plus ; vide ⇒ « ? ». La passerelle assainit à
    /// l'écriture ; le lecteur le refait pour un avis plus ancien.
    public static func sanitizedName(_ raw: String) -> String {
        let kept = String(String.UnicodeScalarView(raw.unicodeScalars.filter { !isUnsafe($0) }))
        let collapsed = kept.split(whereSeparator: \.isWhitespace).joined(separator: " ")
        let bounded = String(String.UnicodeScalarView(collapsed.unicodeScalars.prefix(64)))
            .trimmingCharacters(in: .whitespaces)
        return bounded.isEmpty ? "?" : bounded
    }

    /// Contrôles C0/C1, marques et isolats de direction, séparateurs de ligne —
    /// la même classe que `UNSAFE_NAME_CHARACTERS` du jumeau TS.
    private static let unsafeRanges: [ClosedRange<UInt32>] = [
        0x0000...0x001F, 0x007F...0x009F, 0x061C...0x061C, 0x200B...0x200F,
        0x2028...0x202E, 0x2060...0x2069, 0xFEFF...0xFEFF,
    ]

    private static func isUnsafe(_ scalar: Unicode.Scalar) -> Bool {
        unsafeRanges.contains { $0.contains(scalar.value) }
    }

    public static func compose(_ notice: CaptureNoticeMetadata, language: String?, timeZone: TimeZone?) -> String {
        let lang = normalizedLanguage(language)
        return base(notice, language: lang, timeZone: timeZone) + tallySuffix(notice, language: lang)
    }

    private static func base(_ notice: CaptureNoticeMetadata, language lang: String, timeZone: TimeZone?) -> String {
        let zone = timeZone ?? TimeZone(identifier: "UTC")!
        let actor = actorLabel(notice.actor, language: lang)
        let table = templates[lang] ?? templates["fr"]!
        let template: String
        switch (notice.outcome, notice.captureKind) {
        case (.blocked, .recording): template = table.blockedRecording
        case (.blocked, .screenshot): template = table.blockedScreenshot
        case (.announced, .recording): template = table.recording
        case (.announced, .screenshot): template = table.screenshot
        }
        return template
            .replacingOccurrences(of: "{actor}", with: actor)
            .replacingOccurrences(of: "{date}", with: format(notice.sentAt, template: "ddMMyyyy", language: lang, zone: zone))
            .replacingOccurrences(of: "{time}", with: format(notice.sentAt, template: "jjmm", language: lang, zone: zone))
    }

    /// Le repli stocké dans `Message.content` — français, UTC DIT comme tel.
    public static func fallback(_ notice: CaptureNoticeMetadata) -> String {
        let text = base(notice, language: "fr", timeZone: TimeZone(identifier: "UTC"))
        return (notice.outcome == .blocked ? text : "\(text) (UTC)") + tallySuffix(notice, language: "fr")
    }

    /// Le fuseau d'un identifiant IANA ; absent ou invalide ⇒ UTC.
    public static func timeZone(identifier: String?) -> TimeZone {
        identifier.flatMap(TimeZone.init(identifier:)) ?? TimeZone(identifier: "UTC")!
    }

    private static let formatterCache = Locked(uncheckedState: [String: DateFormatter]())

    private static func format(_ date: Date, template: String, language: String, zone: TimeZone) -> String {
        let key = "\(language)_\(zone.identifier)_\(template)"
        return formatterCache.mutateUnchecked { cache in
            let formatter = cache[key] ?? makeFormatter(template: template, language: language, zone: zone)
            cache[key] = formatter
            return formatter.string(from: date)
        }
    }

    private static func makeFormatter(template: String, language: String, zone: TimeZone) -> DateFormatter {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: language)
        formatter.timeZone = zone
        formatter.setLocalizedDateFormatFromTemplate(template)
        return formatter
    }
}
