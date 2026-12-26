import SwiftUI
import MeeshySDK

extension FeedPostCard {
    /// Le texte de cette publication, tel qu'il se traduit.
    var translatable: TranslatableContent { TranslatableContent(post: post) }

    /// Le texte affiché : l'original, ou la version que la personne a choisie sur ce post ou dans ses réglages.
    var effectiveContent: String { translation.text(of: translatable) }

    /// La langue dans laquelle ce texte se lit à voix haute (#26430).
    var readingLanguage: String? { translation.version(of: translatable).language }

    /// Post « position seule » : aucun média visuel, aucun repost — la carte
    /// devient le visuel principal et le texte part en overlay dessus.
    var isLocationOnlyPost: Bool {
        post.location != nil && !post.hasMedia && post.repost == nil
    }
}
