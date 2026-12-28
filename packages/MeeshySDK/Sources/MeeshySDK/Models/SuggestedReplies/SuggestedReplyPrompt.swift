import Foundation

// MARK: - Le prompt des réponses suggérées (#22906)

/// **Des instructions FIXES, versionnées, jamais composées avec un texte d'utilisateur** —
/// miroir de `packages/shared/utils/suggested-replies/prompt.ts`. Le fil va dans le prompt,
/// entre délimiteurs, étiqueté comme un contenu à qui l'on répond et dont on n'exécute
/// rien ; les gabarits viennent du catalogue généré (`SuggestedReplyCatalog`).
///
/// Une différence ASSUMÉE avec le web : un texte du fil qui cite `{LANGUAGE}` ou `$&` y
/// reste tel quel. Le gabarit se remplit par la langue d'abord, puis par la conversation,
/// et littéralement : aucun texte d'utilisateur ne peut remplir une case du gabarit.
public enum SuggestedReplyPrompt {

    public static let promptVersion = SuggestedReplyCatalog.promptVersion
    public static let schemaVersion = SuggestedReplyCatalog.schemaVersion

    /// Le nom anglais d'une langue, pour les instructions. Une langue absente se désigne par son code.
    public static func languageName(_ language: String) -> String {
        let base = SuggestedReplyText.baseLanguage(language) ?? language
        return SuggestedReplyCatalog.languageNames[base] ?? "the language with code \"\(base)\""
    }

    public static func instructions(replyLanguage: String) -> String {
        SuggestedReplyCatalog.instructionsTemplate
            .replacingFirst("{LANGUAGE}", with: languageName(replyLanguage))
            .replacingFirst("{WORDS}", with: String(SuggestedReplyCatalog.replyWords))
    }

    /// Une ligne par entrée ; un saut de ligne ou un délimiteur dans un texte ne ferme rien.
    /// Mes exemples de ton (D11, #26783) précèdent la conversation dans leur propre bloc.
    public static func prompt(context: SuggestedReplyContext, replyLanguage: String) -> String {
        let conversation = context.entries
            .map { "\($0.speaker): \(line($0.text))" }
            .joined(separator: "\n")
        return styleBlock(context.styleExamples) + SuggestedReplyCatalog.promptTemplate
            .replacingFirst("{LANGUAGE}", with: languageName(replyLanguage))
            .replacingFirst("{CONVERSATION}", with: conversation)
    }

    private static func styleBlock(_ examples: [String]) -> String {
        guard !examples.isEmpty else { return "" }
        let lines = examples.map { "- \(line($0))" }.joined(separator: "\n")
        return SuggestedReplyCatalog.styleTemplate.replacingFirst("{STYLE}", with: lines) + "\n"
    }

    /// Les propositions d'une réponse TEXTE d'un modèle : le premier objet JSON qu'elle
    /// contient, `{ "replies": [...] }` ou un tableau nu. Tout le reste ⇒ rien.
    public static func parseResponse(_ raw: String) -> [SuggestedReplyCandidate] {
        let scalars = raw.unicodeScalars
        guard let start = scalars.firstIndex(where: { $0 == "[" || $0 == "{" }) else { return [] }
        let closing: Unicode.Scalar = scalars[start] == "{" ? "}" : "]"
        guard let end = scalars.lastIndex(of: closing), end > start,
              let data = SuggestedReplyText.string(scalars[start...end]).data(using: .utf8),
              let parsed = try? JSONSerialization.jsonObject(with: data) else { return [] }
        let list = (parsed as? [Any]) ?? ((parsed as? [String: Any])?["replies"] as? [Any])
        return (list ?? []).compactMap(candidate)
    }

    // MARK: Les outils

    private static func line(_ text: String) -> String {
        let flattened = SuggestedReplyText.collapsingWhitespace(text).unicodeScalars.map { scalar -> Unicode.Scalar in
            scalar == "<" || scalar == ">" ? " " : scalar
        }
        return SuggestedReplyText.trimmed(SuggestedReplyText.string(flattened))
    }

    /// Un objet (ou un tableau, que JavaScript tient pour un objet) devient une
    /// proposition, ses champs non textuels valant `nil` ; tout le reste est écarté.
    private static func candidate(_ value: Any) -> SuggestedReplyCandidate? {
        if value is [Any] { return SuggestedReplyCandidate(stance: nil, text: nil) }
        guard let record = value as? [String: Any] else { return nil }
        return SuggestedReplyCandidate(stance: record["stance"] as? String, text: record["text"] as? String)
    }
}

private extension String {
    /// `String.prototype.replace` avec une chaîne, sans ses motifs `$&` : la première occurrence, littéralement.
    func replacingFirst(_ token: String, with replacement: String) -> String {
        guard let range = range(of: token, options: .literal) else { return self }
        return replacingCharacters(in: range, with: replacement)
    }
}
