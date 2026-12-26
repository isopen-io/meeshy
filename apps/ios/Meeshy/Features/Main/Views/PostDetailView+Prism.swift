import SwiftUI
import MeeshySDK
import MeeshyUI

/// **Le Prisme Linguistique du détail d'un post** — le texte servi. Extrait de
/// `PostDetailView.swift` (#10956).
extension PostDetailView {

    /// Le texte de cette publication, tel qu'il se traduit. Le texte d'une story vit dans sa scène : rien ici.
    var translatable: TranslatableContent? {
        displayPost.flatMap { $0.isStory ? nil : TranslatableContent(post: $0) }
    }

    /// Le texte affiché : l'original, ou la version choisie sur ce post ou dans les réglages.
    var effectiveContent: String {
        translatable.map { translation.text(of: $0) } ?? displayPost?.displayContent ?? ""
    }

    /// La langue dans laquelle ce texte se lit à voix haute (#26430).
    var readingLanguage: String? {
        translatable.flatMap { translation.version(of: $0).language }
    }

    /// `[rawURL: token]` outbound-link tracking map du post (nil si aucun lien
    /// tracké → pas de réécriture dans le renderer).
    var postTrackedLinks: [String: String]? {
        let map = displayPost?.trackedLinkMap ?? [:]
        return map.isEmpty ? nil : map
    }

    var textTruncation: (text: String, isTruncated: Bool) {
        let words = effectiveContent.split(separator: " ", omittingEmptySubsequences: true)
        if words.count <= 60 { return (effectiveContent, false) }
        let truncated = words.prefix(60).joined(separator: " ")
        return (truncated, true)
    }
}
