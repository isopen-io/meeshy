import Foundation

/// **La phrase d'une trace pour UN lecteur** (#26335), dans sa langue — miroir de
/// `conversationTraceText` (`packages/shared/utils/conversation-trace.ts`) :
/// mêmes sept langues, mêmes gabarits, langue hors catalogue ⇒ français.
public enum ConversationTraceText {

    private struct Phrases {
        let peek: String
        let screenshot: String
        let recording: String
        /// Le suffixe d'un geste répété ; l'arabe a son propre compte.
        let times: String

        func sentence(_ action: ConversationTraceMetadata.Action) -> String {
            switch action {
            case .peek: return peek
            case .screenshot: return screenshot
            case .recording: return recording
            }
        }
    }

    private static let french = Phrases(
        peek: "{actor} a épié la conversation",
        screenshot: "{actor} a fait une capture d’écran",
        recording: "{actor} a enregistré l’écran",
        times: "{n} fois"
    )

    private static let phrases: [String: Phrases] = [
        "fr": french,
        "en": Phrases(
            peek: "{actor} peeked at the conversation",
            screenshot: "{actor} took a screenshot",
            recording: "{actor} recorded the screen",
            times: "{n} times"
        ),
        "es": Phrases(
            peek: "{actor} espió la conversación",
            screenshot: "{actor} hizo una captura de pantalla",
            recording: "{actor} grabó la pantalla",
            times: "{n} veces"
        ),
        "pt": Phrases(
            peek: "{actor} espiou a conversa",
            screenshot: "{actor} fez uma captura de tela",
            recording: "{actor} gravou a tela",
            times: "{n} vezes"
        ),
        "de": Phrases(
            peek: "{actor} hat in die Unterhaltung gespäht",
            screenshot: "{actor} hat einen Screenshot gemacht",
            recording: "{actor} hat den Bildschirm aufgezeichnet",
            times: "{n}-mal"
        ),
        "it": Phrases(
            peek: "{actor} ha sbirciato la conversazione",
            screenshot: "{actor} ha fatto uno screenshot",
            recording: "{actor} ha registrato lo schermo",
            times: "{n} volte"
        ),
        "ar": Phrases(
            peek: "استرق {actor} النظر إلى المحادثة",
            screenshot: "التقط {actor} لقطة شاشة",
            recording: "سجّل {actor} الشاشة",
            times: "{n} مرة"
        ),
    ]

    public static func compose(_ trace: ConversationTraceMetadata, language: String?) -> String {
        let lang = CaptureNoticeText.normalizedLanguage(language)
        let table = phrases[lang] ?? french
        let name = CaptureNoticeText.sanitizedName(trace.actor.displayName)
        let actor = trace.actor.isAnonymous ? "\(name) (\(CaptureNoticeText.guestWord(lang)))" : name
        let sentence = table.sentence(trace.action).replacingOccurrences(of: "{actor}", with: actor)
        guard let count = trace.count else { return sentence }
        return "\(sentence) · \(times(count, lang, table))"
    }

    /// L'arabe compte au duel (deux), au pluriel (trois à dix dans la centaine), puis au singulier.
    private static func times(_ count: Int, _ language: String, _ table: Phrases) -> String {
        if language == "ar", count == 2 { return "مرتين" }
        let template = language == "ar" && (3...10).contains(count % 100) ? "{n} مرات" : table.times
        return template.replacingOccurrences(of: "{n}", with: "\(count)")
    }
}
