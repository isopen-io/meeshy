import Foundation

/// **Un contenu partagé se dit par son nom et son nombre, jamais par son
/// adresse** (#21958) : « Réel », « 3 réels », « 3 contenus partagés » quand les
/// types sont mêlés, « Contenu partagé » quand le type ne se lit pas. Miroir de `sharedContentBody`
/// (`packages/shared/utils/conversation-preview.ts`), sur le même fichier de cas.
///
/// Le compte vient de la passerelle quand elle a résolu les liens (un lien suivi
/// `/l/<jeton>` ne dit pas son type, #21959) ; sinon des adresses directes TYPÉES
/// lues dans le texte — ce qui vaut aussi pour un message déchiffré sur l'appareil.
enum ConversationPreviewSharedContent {

    private struct Link {
        /// L'adresse telle qu'elle est écrite, ponctuation qui la suit comprise.
        let written: String
        let type: PostType?
        /// Le lien est porté par une phrase de partage (« 🔗 Réel de Rui : … ») : c'est un contenu, même sans type lu.
        let phrased: Bool
    }

    /// L'ordre des types dans le libellé — celui de `SHARED_KINDS`.
    private static let kinds: [PostType] = [.post, .reel, .story, .status]

    private static let sharePhraseMark = "🔗"
    private static let linkTail = CharacterSet(charactersIn: ".,;:!?)]")
    private static let textLink = try? NSRegularExpression(pattern: "https://[^\\s<>\"']+")

    static func body(
        of message: ConversationPreviewMessage, text: ConversationPreviewSegment?, strings: ConversationPreviewStrings
    ) -> ConversationPreviewBody? {
        let written = text?.text ?? ""
        let links = contentLinks(in: written)
        guard let summary = summary(of: message, links: links) else { return nil }
        let present = kinds.filter { (summary.kinds[$0.rawValue] ?? 0) > 0 }
        let only = present.count == 1 ? present.first : nil
        let kind = only.flatMap { summary.kinds[$0.rawValue] == summary.count ? $0 : nil }
        let head = ConversationPreviewSegment.label(headLabel(count: summary.count, kind: kind, strings: strings))
        let caption = caption(of: written, links: links)
        guard case .text(_, let language)? = text, !caption.isEmpty else {
            return ConversationPreviewBody(icon: .forward, segments: [head], sealed: [head])
        }
        let segments = [head, ConversationPreviewSegment.text(caption, language: language)]
        return ConversationPreviewBody(icon: .forward, segments: segments, sealed: segments)
    }

    private static func headLabel(count: Int, kind: PostType?, strings: ConversationPreviewStrings) -> String {
        guard let kind else {
            return count == 1 ? strings(.sharedOne) : strings(.sharedMixedMany, ["count": String(count)])
        }
        return count == 1 ? strings(oneKey(kind)) : strings(manyKey(kind), ["count": String(count)])
    }

    private static func oneKey(_ kind: PostType) -> ConversationPreviewStringKey {
        switch kind {
        case .post: return .sharedPost
        case .reel: return .sharedReel
        case .story: return .sharedStory
        case .status: return .sharedMood
        }
    }

    private static func manyKey(_ kind: PostType) -> ConversationPreviewStringKey {
        switch kind {
        case .post: return .sharedPostMany
        case .reel: return .sharedReelMany
        case .story: return .sharedStoryMany
        case .status: return .sharedMoodMany
        }
    }

    /// Les liens de CONTENU d'un texte (adresse directe ou lien suivi), ligne par ligne.
    private static func contentLinks(in text: String) -> [Link] {
        guard let textLink else { return [] }
        return text.components(separatedBy: "\n").flatMap { line -> [Link] in
            let phrased = line.trimmingCharacters(in: .whitespaces).hasPrefix(sharePhraseMark)
            let source = line as NSString
            return textLink.matches(in: line, range: NSRange(location: 0, length: source.length)).compactMap { match in
                let written = source.substring(with: match.range)
                guard let target = ContentLinkTarget.parse(trimmingTail(written)) else { return nil }
                guard case .content(let path) = target else { return Link(written: written, type: nil, phrased: phrased) }
                return Link(written: written, type: path.type, phrased: phrased)
            }
        }
    }

    private static func trimmingTail(_ link: String) -> String {
        var scalars = Array(link.unicodeScalars)
        while let last = scalars.last, linkTail.contains(last) { scalars.removeLast() }
        return String(String.UnicodeScalarView(scalars))
    }

    /// Le compte servi par la passerelle ; sinon celui que le texte permet : les adresses directes TYPÉES, plus les
    /// liens d'une phrase de partage dont le type ne se lit pas (ils comptent, sans type).
    private static func summary(of message: ConversationPreviewMessage, links: [Link]) -> LastMessageSharedContentSummary? {
        if let served = message.sharedContentSummary, served.count > 0 { return served }
        let counted = links.filter { $0.type != nil || $0.phrased }
        guard !counted.isEmpty else { return nil }
        let kinds = Dictionary(counted.compactMap(\.type).map { ($0.rawValue, 1) }, uniquingKeysWith: +)
        return LastMessageSharedContentSummary(count: counted.count, kinds: kinds)
    }

    /// La légende d'un partage : le texte sans ses liens de contenu ni la phrase
    /// de partage (« 🔗 Réel de Rui : … »), que le libellé remplace.
    private static func caption(of text: String, links: [Link]) -> String {
        let stripped = links.reduce(text) { rest, link in rest.replacingOccurrences(of: link.written, with: "") }
        return stripped
            .components(separatedBy: "\n")
            .map { $0.split(separator: " ", omittingEmptySubsequences: true).joined(separator: " ") }
            .filter { !$0.isEmpty && !$0.hasPrefix(sharePhraseMark) }
            .joined(separator: " ")
    }
}
