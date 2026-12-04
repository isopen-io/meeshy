import Foundation

/// **La carte remplace le lien** (#21306, parapluie #21305) : quand un texte
/// porte l'adresse d'un contenu Meeshy que l'écran rend en CARTE, l'adresse
/// quitte le texte AFFICHÉ — avec la phrase « 🔗 Réel de X : » que le partage
/// compose devant elle (`share.*.shareText`), dans n'importe quelle langue. Le
/// texte qui l'entoure reste.
///
/// Règle d'affichage seulement : le contenu stocké n'est jamais réécrit, donc
/// un client qui ne rend pas la carte garde son lien.
public enum ContentLinkDisplayText {

    /// Le glyphe qui ouvre la phrase de partage générée.
    static let shareGlyph = "🔗"

    public static func hiding(_ url: String, in text: String) -> String {
        let link = url.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !link.isEmpty, text.contains(link) else { return text }
        let kept = text.components(separatedBy: "\n").compactMap { line in
            line.contains(link) ? lineWithout(link, line) : .some(line)
        }
        return kept.joined(separator: "\n").trimmingCharacters(in: .whitespacesAndNewlines)
    }

    /// La ligne sans l'adresse ; `nil` quand il n'en reste rien qu'on lise —
    /// du blanc, ou la phrase « 🔗 <type> de <auteur> : » qui l'annonçait.
    private static func lineWithout(_ link: String, _ line: String) -> String? {
        let pieces = line.components(separatedBy: link)
            .map { $0.trimmingCharacters(in: .whitespaces) }
            .filter { !$0.isEmpty }
        let remainder = pieces.joined(separator: " ")
        guard !remainder.isEmpty, !isSharePhrase(remainder) else { return nil }
        return remainder
    }

    /// « 🔗 Reel by X: », « 🔗 Réel de X : », « 🔗 مقطع X: » — le glyphe en tête,
    /// les deux-points en fin, une fois l'adresse partie.
    private static func isSharePhrase(_ remainder: String) -> Bool {
        remainder.hasPrefix(shareGlyph) && (remainder.hasSuffix(":") || remainder.hasSuffix("："))
    }
}
