import Foundation

/// La question de langue à l'envoi : « Ce message semble être en anglais. » (#26317)
///
/// Miroir de `packages/shared/utils/compose-language-question.ts`, qui fait foi ;
/// vecteurs `fixtures/reading-modes/compose-language-question.vectors.json`. Une
/// détection ne change jamais la langue en silence : elle pose une question, une
/// fois par brouillon.
public enum ComposeLanguageQuestion {
    public static let confidence = 0.9
    public static let minimumLetters = 12
    /// Une lettre chinoise, japonaise, coréenne ou thaïe porte plus qu'une lettre latine.
    public static let minimumDenseLetters = 6

    private static let silentPatterns = ["[^\\s@]+@[^\\s@]+\\.[^\\s@]+", "(?i)(?:https?://|www\\.)\\S+", "[@#][\\p{L}\\p{N}_.-]+"]
    private static let densePattern = "[\\p{Han}\\p{Hiragana}\\p{Katakana}\\p{Hangul}\\p{Thai}]"

    /// La langue à proposer, ou `nil` : on envoie sans rien demander.
    public static func resolve(
        text: String, declared: String, isDeclaredByHand: Bool, wasAnswered: Bool,
        detected: (language: String, confidence: Double)?
    ) -> String? {
        guard !isDeclaredByHand, !wasAnswered, let detected, detected.confidence >= confidence,
              let language = MeeshyUser.normalizeLanguageCode(detected.language),
              LanguageData.supportedCodeSet.contains(language),
              language != MeeshyUser.normalizeLanguageCode(declared),
              speaksEnough(text) else { return nil }
        return language
    }

    /// Liens, adresses, mentions, mots-dièse, emojis et chiffres ne disent rien d'une langue.
    public static func speaksEnough(_ text: String) -> Bool {
        let spoken = silentPatterns.reduce(text) { $0.replacingOccurrences(of: $1, with: " ", options: .regularExpression) }
        return count(densePattern, in: spoken) >= minimumDenseLetters || count("\\p{L}", in: spoken) >= minimumLetters
    }

    private static func count(_ pattern: String, in text: String) -> Int {
        guard let expression = try? NSRegularExpression(pattern: pattern) else { return 0 }
        return expression.numberOfMatches(in: text, range: NSRange(text.startIndex..., in: text))
    }
}
