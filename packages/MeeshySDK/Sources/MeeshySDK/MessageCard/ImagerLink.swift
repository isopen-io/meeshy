import Foundation

/// **UN LIEN S'IMAGE** (#25964) — LOI PURE à trois miroirs, vecteurs
/// `packages/shared/fixtures/imager/link.vectors.json`.
///
/// Le premier lien d'un texte se peint à part — contenu Meeshy, pastille,
/// carte, bannière, fond — ou reste écrit dans le texte. Peint à part, il
/// QUITTE le texte : la même adresse ne s'affiche jamais deux fois. La bannière
/// et le fond demandent une image d'aperçu, le contenu une publication Meeshy
/// lue ; à défaut, la carte prend le relais.
///
/// « Lien » est ici une ADRESSE. Le trait entre la citation et la réponse est
/// la « liaison » (`MessageCardLinkID`).
public enum ImagerLinkForm: String, CaseIterable, Codable, Sendable {
    case content, text, chip, card, banner, backdrop

    public static let `default`: ImagerLinkForm = .content

    /// - Parameters:
    ///   - image: l'aperçu a une image.
    ///   - backdropTaken: un autre fond couvre déjà la carte.
    ///   - content: le lien désigne une publication Meeshy que l'on a pu lire.
    public static func offered(image: Bool, backdropTaken: Bool, content: Bool = false) -> [ImagerLinkForm] {
        allCases.filter { form in
            switch form {
            case .content: return content
            case .text, .chip, .card: return true
            case .banner: return image
            case .backdrop: return image && !backdropTaken
            }
        }
    }

    /// La forme qui se peint : celle voulue, sinon la carte.
    public func painted(image: Bool, backdropTaken: Bool, content: Bool = false) -> ImagerLinkForm {
        Self.offered(image: image, backdropTaken: backdropTaken, content: content).contains(self) ? self : .card
    }
}

public enum ImagerLinkPlace: String, CaseIterable, Codable, Sendable {
    case above, below

    public static let `default`: ImagerLinkPlace = .below
}

public struct ImagerLinkPreview: Equatable, Sendable {
    public let title: String?
    public let description: String?

    public init(title: String?, description: String?) {
        self.title = title
        self.description = description
    }
}

/// Ce que le lien écrit : son titre d'aperçu, sinon son hôte et son adresse —
/// jamais deux fois la même chaîne.
public struct ImagerLinkFace: Equatable, Sendable {
    public let title: String
    public let detail: String?
    public let host: String
    public let monogram: String
}

public struct ImagerLink: Equatable, Sendable {
    public let url: String
    /// L'hôte, en minuscules, sans « www. » ; son port s'il en a un.
    public let host: String
    /// L'hôte et le chemin, sans requête ni ancre — ce qui se lit.
    public let address: String
    /// Le texte une fois le lien retiré.
    public let words: String

    /// Le PREMIER lien http(s) ou www. de `text` — `nil` : aucun.
    public init?(in text: String) {
        let whole = text as NSString
        let found = Self.candidate.rangeOfFirstMatch(in: text, range: NSRange(location: 0, length: whole.length))
        guard found.location != NSNotFound else { return nil }
        let raw = Self.trimmed(whole.substring(with: found))
        let url = raw.lowercased().hasPrefix("www.") ? "https://\(raw)" : raw
        let address = url as NSString
        guard let split = Self.split.firstMatch(in: url, range: NSRange(location: 0, length: address.length)) else { return nil }
        let authority = address.substring(with: split.range(at: 1)).components(separatedBy: "@").last ?? ""
        guard !authority.isEmpty else { return nil }
        let lowered = authority.lowercased()
        let host = lowered.hasPrefix("www.") ? String(lowered.dropFirst(4)) : lowered
        var path = Substring(address.substring(with: split.range(at: 2)))
        while path.hasSuffix("/") { path = path.dropLast() }
        self.url = url
        self.host = host
        self.address = host + path
        self.words = Self.words(before: whole.substring(to: found.location),
                                after: whole.substring(from: found.location + (raw as NSString).length))
    }

    /// Le texte que la carte peint — `nil` : aucun.
    public static func paintedText(_ text: String, form: ImagerLinkForm, textHidden: Bool, linkHidden: Bool) -> String? {
        guard let link = ImagerLink(in: text) else { return textHidden ? nil : written(text) }
        if linkHidden || form != .text { return textHidden ? nil : written(link.words) }
        return textHidden ? link.url : text
    }

    public func face(_ preview: ImagerLinkPreview?) -> ImagerLinkFace {
        let title = Self.said(preview?.title)
        let bare = title == nil && address != host ? address : nil
        return ImagerLinkFace(title: title ?? host, detail: Self.said(preview?.description) ?? bare,
                              host: host, monogram: String(host.prefix(1)).uppercased())
    }

    // MARK: - La détection, identique à la loi TypeScript

    /// `\s` de JavaScript compte la tabulation verticale et l'espace U+FEFF, pas celui d'ICU.
    private static let candidate = expression("(?:https?://|www\\.)[^\\s\\u000B\\uFEFF<>\"«»]+", .caseInsensitive)
    private static let split = expression("^https?://([^/?#]+)([^?#]*)", .caseInsensitive)
    private static let label = expression("\\[([^\\]\\n]+)\\]\\(\\z")
    private static let trailing = Set(".,;:!?…'’*_~".unicodeScalars)
    private static let openings: [Unicode.Scalar: Unicode.Scalar] = [")": "(", "]": "[", "}": "{"]
    private static let blank = CharacterSet.whitespacesAndNewlines.union(CharacterSet(charactersIn: "\u{FEFF}"))

    private static func expression(_ pattern: String, _ options: NSRegularExpression.Options = []) -> NSRegularExpression {
        guard let expression = try? NSRegularExpression(pattern: pattern, options: options) else {
            preconditionFailure("motif invalide : \(pattern)")
        }
        return expression
    }

    /// Retire du bout ce qui appartient à la phrase : sa ponctuation, et une
    /// fermeture que l'adresse n'a pas ouverte.
    private static func trimmed(_ raw: String) -> String {
        var scalars = Array(raw.unicodeScalars)
        while let last = scalars.last {
            let orphan = openings[last].map { opening in
                scalars.lazy.filter { $0 == last }.count > scalars.lazy.filter { $0 == opening }.count
            } ?? false
            guard orphan || trailing.contains(last) else { break }
            scalars.removeLast()
        }
        var kept = String.UnicodeScalarView()
        kept.append(contentsOf: scalars)
        return String(kept)
    }

    /// Recolle la phrase autour du lien retiré : la ponctuation qui suivait se
    /// colle au mot d'avant, le libellé d'un lien markdown reste.
    private static func seam(_ before: String, _ after: String) -> String {
        if after.hasPrefix(")") {
            let text = before as NSString
            if let match = label.firstMatch(in: before, range: NSRange(location: 0, length: text.length)) {
                return text.substring(to: match.range.location) + text.substring(with: match.range(at: 1)) + after.dropFirst()
            }
            if before.hasSuffix("(") { return before.dropLast() + String(after.dropFirst()) }
        }
        guard let next = after.unicodeScalars.first, ",.;:!?…".unicodeScalars.contains(next) else { return before + after }
        var kept = Substring(before)
        while kept.hasSuffix(" ") || kept.hasSuffix("\t") { kept = kept.dropLast() }
        return kept + after
    }

    private static func words(before: String, after: String) -> String {
        seam(before, after)
            .replacingOccurrences(of: "[ \\t]+", with: " ", options: .regularExpression)
            .replacingOccurrences(of: " *\\n *", with: "\n", options: .regularExpression)
            .replacingOccurrences(of: "\\n{3,}", with: "\n\n", options: .regularExpression)
            .trimmingCharacters(in: blank)
    }

    private static func written(_ text: String) -> String? {
        text.trimmingCharacters(in: blank).isEmpty ? nil : text
    }

    private static func said(_ text: String?) -> String? {
        let said = (text ?? "").trimmingCharacters(in: blank)
        return said.isEmpty ? nil : said
    }
}
