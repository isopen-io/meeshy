import Foundation

// MARK: - La loi de sortie des réponses suggérées (#22903)

/// **Ce qu'un modèle propose ne s'affiche qu'après elle** — miroir à l'identique de
/// `packages/shared/utils/suggested-replies/output.ts`.
///
/// Une proposition est refusée quand elle est vide ou trop longue (huit mots, soixante
/// unités UTF-16) ; contient un chiffre, un lien, une adresse, une mention ou un
/// mot-dièse ; n'est pas dans l'écriture de la langue demandée ; contient un mot
/// interdit ; recopie le message reçu ; ou répète une proposition déjà gardée. Une
/// proposition sans lettre ni émoji est refusée aussi.
///
/// Puis : trois au plus, complétées par le plancher ; au moins une posture non positive
/// quand le plancher en offre une ; moins de deux ⇒ rien.
public enum SuggestedReplyOutputLaw {

    /// Retire les blancs en trop et les guillemets qu'un modèle met autour d'une réponse.
    public static func clean(_ text: String) -> String {
        let scalars = Array(SuggestedReplyText.collapsingWhitespace(text).unicodeScalars)
        guard let first = scalars.firstIndex(where: { !isWrapping($0) }),
              let last = scalars.lastIndex(where: { !isWrapping($0) }) else { return "" }
        return SuggestedReplyText.trimmed(SuggestedReplyText.string(scalars[first...last]))
    }

    /// La proposition, nettoyée, si elle passe les verrous ; `nil` sinon.
    public static func acceptCandidate(
        _ candidate: SuggestedReplyCandidate,
        replyLanguage: String,
        incomingText: String?
    ) -> SuggestedReply? {
        guard let rawStance = candidate.stance, let stance = SuggestedReplyStance(rawValue: rawStance) else { return nil }
        let text = clean(candidate.text ?? "")
        guard fitsLength(text), hasLetter(text) || hasSymbol(text) else { return nil }
        guard !hasDigit(text), !hasLink(text), !hasDomain(text) else { return nil }
        guard fitsScript(text, language: SuggestedReplyText.baseLanguage(replyLanguage) ?? replyLanguage) else { return nil }
        let tokens = SuggestedReplyText.tokens(text)
        guard !SuggestedReplyText.containsAny(tokens, needles: blockedNeedles) else { return nil }
        guard !isEcho(tokens, incoming: SuggestedReplyText.tokens(incomingText ?? "")) else { return nil }
        return SuggestedReply(stance: stance, text: text)
    }

    public static func accept(
        candidates: [SuggestedReplyCandidate],
        replyLanguage: String,
        incomingText: String?,
        floor: [SuggestedReply]
    ) -> [SuggestedReply]? {
        var kept: [SuggestedReply] = []
        var seen: Set<String> = []
        let accepted = candidates.compactMap { acceptCandidate($0, replyLanguage: replyLanguage, incomingText: incomingText) }
        for reply in accepted + floor {
            let key = identity(reply.text)
            guard kept.count < 3, !seen.contains(key) else { continue }
            seen.insert(key)
            kept.append(reply)
        }
        guard kept.count >= 2 else { return nil }
        let balancing = floor.first { $0.stance != .positive && !seen.contains(identity($0.text)) }
        if kept.allSatisfy({ $0.stance == .positive }), let balancing {
            kept[kept.count - 1] = balancing
        }
        return kept
    }

    // MARK: Les verrous

    private static let blockedNeedles: [[String]] = SuggestedReplyCatalog.languages
        .flatMap { SuggestedReplyCatalog.blocked[$0] ?? [] }
        .map { SuggestedReplyText.tokens($0) }

    private static let latinLanguages: Set<String> = ["fr", "en", "es", "de", "pt", "it"]

    private static let domain = LiteralRegex.compile(
        pattern: "[a-z0-9-]+\\.(?:com|net|org|fr|io|me|co|de|es|it|pt|br|uk|info|app|ly|gl|xyz|be|ch|ca)(?![a-z])"
    )

    /// Soixante unités UTF-16 au plus (la longueur d'une chaîne JavaScript), huit mots au plus.
    private static func fitsLength(_ text: String) -> Bool {
        let length = text.utf16.count
        guard length > 0, length <= SuggestedReplyCatalog.replyChars else { return false }
        return text.unicodeScalars.filter { $0 == " " }.count + 1 <= SuggestedReplyCatalog.replyWords
    }

    private static func isWrapping(_ scalar: Unicode.Scalar) -> Bool {
        switch scalar.value {
        case 0x22, 0x27, 0x201C, 0x201D, 0xAB, 0xBB, 0x2018, 0x2019: true
        default: SuggestedReplyText.isWhitespace(scalar)
        }
    }

    private static func hasLetter(_ text: String) -> Bool {
        text.unicodeScalars.contains(where: SuggestedReplyText.isLetter)
    }

    private static func hasSymbol(_ text: String) -> Bool {
        text.unicodeScalars.contains { $0.value >= 0x2600 }
    }

    private static func hasDigit(_ text: String) -> Bool {
        text.unicodeScalars.contains { scalar in
            switch scalar.value {
            case 0x30...0x39, 0x660...0x669, 0x6F0...0x6F9: true
            default: false
            }
        }
    }

    /// `/https?:\/\/|www\.|[@#]/i` : un motif ASCII sans drapeau `u`, que la casse ASCII seule plie.
    private static func hasLink(_ text: String) -> Bool {
        let lowered = asciiLowered(text)
        return ["http://", "https://", "www.", "@", "#"].contains { SuggestedReplyText.containsScalars(lowered, $0) }
    }

    /// Le motif de domaine, lu sur le texte replié en casse ASCII : c'est exactement ce que
    /// fait le drapeau `i` d'une expression JavaScript sans drapeau `u`.
    private static func hasDomain(_ text: String) -> Bool {
        let lowered = asciiLowered(text)
        return domain.firstMatch(in: lowered, range: NSRange(lowered.startIndex..<lowered.endIndex, in: lowered)) != nil
    }

    private static func asciiLowered(_ text: String) -> String {
        SuggestedReplyText.string(text.unicodeScalars.map { scalar in
            guard (0x41...0x5A).contains(scalar.value), let lower = Unicode.Scalar(scalar.value + 0x20) else { return scalar }
            return lower
        })
    }

    private static func fitsScript(_ text: String, language: String) -> Bool {
        let scalars = text.unicodeScalars
        let arabic = scalars.contains(where: isArabic)
        if language == "ar" {
            return !scalars.contains(where: isLatin) && (arabic || !scalars.contains(where: SuggestedReplyText.isLetter))
        }
        if latinLanguages.contains(language) { return !arabic && !scalars.contains(where: isCJK) }
        return true
    }

    private static func isArabic(_ scalar: Unicode.Scalar) -> Bool {
        switch scalar.value {
        case 0x600...0x6FF, 0x750...0x77F, 0x8A0...0x8FF: true
        default: false
        }
    }

    private static func isLatin(_ scalar: Unicode.Scalar) -> Bool {
        switch scalar.value {
        case 0x41...0x5A, 0x61...0x7A, 0xC0...0x24F: true
        default: false
        }
    }

    private static func isCJK(_ scalar: Unicode.Scalar) -> Bool {
        switch scalar.value {
        case 0x3040...0x30FF, 0x3400...0x9FFF, 0xAC00...0xD7AF: true
        default: false
        }
    }

    private static func identity(_ text: String) -> String {
        let tokens = SuggestedReplyText.tokens(text)
        return tokens.isEmpty ? text : tokens.joined(separator: " ")
    }

    private static func isEcho(_ tokens: [String], incoming: [String]) -> Bool {
        guard !tokens.isEmpty, !incoming.isEmpty else { return false }
        if tokens.joined(separator: " ") == incoming.joined(separator: " ") { return true }
        guard tokens.count >= 4 else { return false }
        let known = Set(incoming)
        return Double(tokens.filter { known.contains($0) }.count) / Double(tokens.count) >= 0.8
    }
}
