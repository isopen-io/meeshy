import Foundation

// MARK: - La lecture d'un texte par les réponses suggérées (#22904)

/// **Normalisation, mots, question** — miroir à l'identique de
/// `packages/shared/utils/suggested-replies/text.ts`. Un écart d'un caractère ferait
/// reconnaître une situation sur une plateforme et pas sur une autre.
///
/// Tout se lit par SCALAIRE Unicode, jamais par `Character` : le web lit des points de
/// code, et un groupe de graphèmes (une lettre suivie d'une marque, une séquence d'émoji)
/// réunirait ce que lui sépare. Les blancs sont ceux de `\s` en JavaScript.
public enum SuggestedReplyText {

    /// NFD, retrait des marques combinantes latines, des voyelles brèves arabes et du
    /// tatweel, minuscules, puis `œ`→`oe`, `æ`→`ae`, `ٱ`→`ا`, `ى`→`ي`, `ة`→`ه`.
    public static func normalized(_ text: String) -> String {
        var stripped = String.UnicodeScalarView()
        for scalar in text.decomposedStringWithCanonicalMapping.unicodeScalars where !isStrippedMark(scalar) {
            stripped.append(scalar)
        }
        var folded = String.UnicodeScalarView()
        for scalar in String(stripped).lowercased().unicodeScalars {
            switch scalar.value {
            case 0x153: folded.append(contentsOf: "oe".unicodeScalars)
            case 0xE6: folded.append(contentsOf: "ae".unicodeScalars)
            case 0x671: folded.append(contentsOf: "\u{0627}".unicodeScalars)
            case 0x649: folded.append(contentsOf: "\u{064A}".unicodeScalars)
            case 0x629: folded.append(contentsOf: "\u{0647}".unicodeScalars)
            default: folded.append(scalar)
            }
        }
        return String(folded)
    }

    /// Les suites maximales de lettres (L) et de chiffres décimaux (Nd) du texte normalisé.
    public static func tokens(_ text: String) -> [String] {
        var found: [String] = []
        var current = String.UnicodeScalarView()
        for scalar in normalized(text).unicodeScalars {
            if isWordScalar(scalar) {
                current.append(scalar)
                continue
            }
            guard !current.isEmpty else { continue }
            found.append(String(current))
            current = String.UnicodeScalarView()
        }
        if !current.isEmpty { found.append(String(current)) }
        return found
    }

    /// La dernière suite de ponctuation finale contient un point d'interrogation ; à
    /// défaut de ponctuation finale, le texte commence par `¿`.
    public static func isQuestion(_ text: String) -> Bool {
        let scalars = Array(text.unicodeScalars)
        guard let last = scalars.lastIndex(where: { terminals.contains($0) }) else {
            return trimmedStart(text).unicodeScalars.first == "¿"
        }
        var index = last
        while index >= 0, terminals.contains(scalars[index]) {
            if questionMarks.contains(scalars[index]) { return true }
            index -= 1
        }
        return false
    }

    /// Le texte contient-il l'une des expressions, mot pour mot et à la suite ?
    public static func containsPhrase(_ tokens: [String], phrases: [String]) -> Bool {
        containsAny(tokens, needles: phrases.map { Self.tokens($0) })
    }

    /// Le code de base d'une langue : `pt-BR` → `pt`, `FR` → `fr`, vide ⇒ `nil`.
    public static func baseLanguage(_ language: String?) -> String? {
        let lowered = trimmed(language ?? "").lowercased()
        let base = string(lowered.unicodeScalars.prefix { $0 != "-" && $0 != "_" })
        return base.isEmpty ? nil : base
    }

    // MARK: Les outils partagés par les lois sœurs

    /// Les expressions sont déjà découpées en mots : la recherche se fait sans re-normaliser.
    static func containsAny(_ tokens: [String], needles: [[String]]) -> Bool {
        needles.contains { needle in
            guard !needle.isEmpty, needle.count <= tokens.count else { return false }
            return (0...(tokens.count - needle.count)).contains { start in
                needle.indices.allSatisfy { tokens[start + $0] == needle[$0] }
            }
        }
    }

    /// `String.prototype.includes` : une suite de scalaires contiguë, jamais un groupe de graphèmes.
    static func containsScalars(_ text: String, _ needle: String) -> Bool {
        let haystack = Array(text.unicodeScalars)
        let pin = Array(needle.unicodeScalars)
        guard !pin.isEmpty else { return true }
        guard pin.count <= haystack.count else { return false }
        return (0...(haystack.count - pin.count)).contains { start in
            pin.indices.allSatisfy { haystack[start + $0] == pin[$0] }
        }
    }

    /// Les blancs de `\s` et de `String.prototype.trim` en JavaScript.
    static func isWhitespace(_ scalar: Unicode.Scalar) -> Bool {
        switch scalar.value {
        case 0x09...0x0D, 0x20, 0xA0, 0x1680, 0x2000...0x200A, 0x2028, 0x2029, 0x202F, 0x205F, 0x3000, 0xFEFF:
            return true
        default:
            return false
        }
    }

    /// `String.prototype.trim`.
    static func trimmed(_ text: String) -> String {
        let scalars = Array(text.unicodeScalars)
        guard let first = scalars.firstIndex(where: { !isWhitespace($0) }),
              let last = scalars.lastIndex(where: { !isWhitespace($0) }) else { return "" }
        return string(scalars[first...last])
    }

    /// `String.prototype.trimStart`.
    static func trimmedStart(_ text: String) -> String {
        string(text.unicodeScalars.drop { isWhitespace($0) })
    }

    /// `text.replace(/\s+/g, ' ')`.
    static func collapsingWhitespace(_ text: String) -> String {
        var collapsed = String.UnicodeScalarView()
        var inRun = false
        for scalar in text.unicodeScalars {
            if isWhitespace(scalar) {
                if !inRun { collapsed.append(" ") }
                inRun = true
                continue
            }
            inRun = false
            collapsed.append(scalar)
        }
        return String(collapsed)
    }

    /// `text.split(/\s+/).filter(word => word.length > 0)`.
    static func words(_ text: String) -> [String] {
        var found: [String] = []
        var current = String.UnicodeScalarView()
        for scalar in text.unicodeScalars {
            if !isWhitespace(scalar) {
                current.append(scalar)
                continue
            }
            guard !current.isEmpty else { continue }
            found.append(String(current))
            current = String.UnicodeScalarView()
        }
        if !current.isEmpty { found.append(String(current)) }
        return found
    }

    static func string<S: Sequence>(_ scalars: S) -> String where S.Element == Unicode.Scalar {
        var view = String.UnicodeScalarView()
        view.append(contentsOf: scalars)
        return String(view)
    }

    static func isLetter(_ scalar: Unicode.Scalar) -> Bool {
        switch scalar.properties.generalCategory {
        case .uppercaseLetter, .lowercaseLetter, .titlecaseLetter, .modifierLetter, .otherLetter: true
        default: false
        }
    }

    private static func isWordScalar(_ scalar: Unicode.Scalar) -> Bool {
        isLetter(scalar) || scalar.properties.generalCategory == .decimalNumber
    }

    private static func isStrippedMark(_ scalar: Unicode.Scalar) -> Bool {
        switch scalar.value {
        case 0x300...0x36F, 0x64B...0x65F, 0x670, 0x640: true
        default: false
        }
    }

    private static let terminals: Set<Unicode.Scalar> = [".", "!", "?", "\u{061F}", "\u{FF1F}", "\u{2026}", "\u{3002}", "\u{FF01}"]
    private static let questionMarks: Set<Unicode.Scalar> = ["?", "\u{061F}", "\u{FF1F}"]
}
