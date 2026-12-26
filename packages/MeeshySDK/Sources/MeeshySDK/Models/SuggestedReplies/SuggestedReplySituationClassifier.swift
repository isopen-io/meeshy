import Foundation

// MARK: - Le classifieur du plancher (#22904)

/// **La situation du dernier message reçu, par des règles et des lexiques, sans modèle** —
/// miroir à l'identique de `packages/shared/utils/suggested-replies/situation.ts`.
///
/// 1. Le genre d'abord : un appel manqué, une position partagée.
/// 2. Le texte servi, dans la langue de ce texte : les règles du catalogue s'essaient dans
///    l'ordre, la première qui convient gagne. Une question qu'aucune règle ne prend est
///    une question fermée.
/// 3. Une langue hors catalogue ne lit que le rire (motifs et émojis, sans lexique).
/// 4. Une photo, une vidéo ou un sticker dont le texte ne dit rien : `media`.
///
/// `nil` ⇒ le plancher se tait.
public enum SuggestedReplySituationClassifier {

    public static func classify(
        text: String?,
        kind: SuggestedReplyItemKind = .text,
        language: String?
    ) -> SuggestedReplySituation? {
        switch kind {
        case .missedCall: return .missedCall
        case .location: return .location
        default: break
        }
        let trimmed = SuggestedReplyText.trimmed(text ?? "")
        let catalogLanguage = SuggestedReplyText.baseLanguage(language).flatMap { base in
            SuggestedReplyCatalog.languages.contains(base) ? base : nil
        }
        if !trimmed.isEmpty, let situation = classifyText(trimmed, language: catalogLanguage) {
            return situation
        }
        return mediaKinds.contains(kind) ? .media : nil
    }

    /// Le texte touche-t-il un sujet où l'on se tait (lu dans toutes les langues) ?
    public static func isSensitive(_ text: String?) -> Bool {
        let value = SuggestedReplyText.trimmed(text ?? "")
        return !value.isEmpty && SuggestedReplyText.containsAny(SuggestedReplyText.tokens(value), needles: sensitiveNeedles)
    }

    // MARK: Les tables, lues UNE fois dans le catalogue généré

    struct Rule: Sendable {
        let situation: SuggestedReplySituation
        let question: Bool
        let maxTokens: Int?
    }

    /// Une règle dont la situation n'est pas connue de ce miroir est écartée : le témoin
    /// `everyRuleNamesAKnownSituation` rougit, jamais une classification au hasard.
    static let rules: [Rule] = SuggestedReplyCatalog.rules.compactMap { rule in
        SuggestedReplySituation(rawValue: rule.situation).map {
            Rule(situation: $0, question: rule.question, maxTokens: rule.maxTokens)
        }
    }

    /// Les expressions du lexique, déjà découpées en mots, par situation puis par langue.
    static let lexicon: [String: [String: [[String]]]] = SuggestedReplyCatalog.lexicon.mapValues { byLanguage in
        byLanguage.mapValues { phrases in phrases.map { SuggestedReplyText.tokens($0) } }
    }

    /// Un motif qu'ICU refuserait est écarté : le témoin `everyLaughterPatternCompiles` rougit.
    static let laughterPatterns: [NSRegularExpression] = SuggestedReplyCatalog.laughterPatterns.compactMap {
        try? NSRegularExpression(pattern: $0)
    }

    static let sensitiveNeedles: [[String]] = SuggestedReplyCatalog.languages
        .flatMap { SuggestedReplyCatalog.sensitive[$0] ?? [] }
        .map { SuggestedReplyText.tokens($0) }

    private static let mediaKinds: Set<SuggestedReplyItemKind> = [.image, .video, .sticker]

    // MARK: La lecture du texte

    private static func classifyText(_ text: String, language: String?) -> SuggestedReplySituation? {
        let tokens = SuggestedReplyText.tokens(text)
        guard let language else { return isLaughter(text, tokens: tokens, language: nil) ? .laughter : nil }
        let question = SuggestedReplyText.isQuestion(text)
        let rule = rules.first { candidate in
            if candidate.question && !question { return false }
            if let maxTokens = candidate.maxTokens, tokens.count > maxTokens { return false }
            if candidate.situation == .laughter { return isLaughter(text, tokens: tokens, language: language) }
            return SuggestedReplyText.containsAny(tokens, needles: needles(candidate.situation, language))
        }
        if let rule { return rule.situation }
        return question ? .yesNoQuestion : nil
    }

    private static func isLaughter(_ text: String, tokens: [String], language: String?) -> Bool {
        if SuggestedReplyCatalog.laughterEmoji.contains(where: { SuggestedReplyText.containsScalars(text, $0) }) {
            return true
        }
        if tokens.contains(where: { token in laughterPatterns.contains { matches($0, token) } }) {
            return true
        }
        guard let language else { return false }
        return SuggestedReplyText.containsAny(tokens, needles: needles(.laughter, language))
    }

    private static func needles(_ situation: SuggestedReplySituation, _ language: String) -> [[String]] {
        lexicon[situation.rawValue]?[language] ?? []
    }

    private static func matches(_ pattern: NSRegularExpression, _ token: String) -> Bool {
        pattern.firstMatch(in: token, range: NSRange(token.startIndex..<token.endIndex, in: token)) != nil
    }
}
