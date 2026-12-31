import Foundation

/// La langue qu'une conversation retient : on écrit à quelqu'un dans la langue
/// qu'on lui écrivait déjà. (#26727)
///
/// Miroir de `packages/shared/utils/compose-language-memory.ts`, qui fait foi ;
/// vecteurs `fixtures/reading-modes/compose-language-memory.vectors.json`. Quatre
/// rangs : la décision de l'auteur pour ce brouillon, le brouillon repris, la
/// dernière langue écrite dans la conversation, la langue de l'interface. Hors
/// d'une conversation, `remembered` reste `nil` et l'interface garde son rang.
public enum ComposeLanguageMemory {
    public enum Source: String, Sendable {
        case chosen, draft, conversation, interface
    }

    public struct Resolved: Equatable, Sendable {
        public let language: String
        public let source: Source

        public init(language: String, source: Source) {
            self.language = language
            self.source = source
        }
    }

    public static let fallback = "fr"

    /// La langue dans laquelle le prochain texte part, et ce qui la désigne.
    public static func resolve(chosen: String?, draft: String?, remembered: String?, interfaceLanguage: String?) -> Resolved {
        let ranks: [(code: String?, source: Source)] = [(chosen, .chosen), (draft, .draft), (remembered, .conversation)]
        let held = ranks.lazy.compactMap { rank in known(rank.code).map { Resolved(language: $0, source: rank.source) } }.first
        return held ?? Resolved(language: known(interfaceLanguage) ?? fallback, source: .interface)
    }

    /// Ce que la conversation retient après un envoi : la langue d'un TEXTE parti, sinon ce qu'elle retenait.
    public static func remember(text: String, sent: String?, remembered: String?) -> String? {
        let before = known(remembered)
        guard !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return before }
        return known(sent) ?? before
    }

    private static func known(_ code: String?) -> String? {
        guard let language = MeeshyUser.normalizeLanguageCode(code), LanguageData.supportedCodeSet.contains(language) else { return nil }
        return language
    }
}
