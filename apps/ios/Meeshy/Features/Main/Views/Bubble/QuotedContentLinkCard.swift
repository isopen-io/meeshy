import SwiftUI
import MeeshySDK
import MeeshyUI

/// La carte du contenu Meeshy qu'une citation montre, à la place où une image
/// citée pose sa vignette (`QuotedReplyPresentation.contentCard(for:)`). La
/// même carte vivante que la bulle d'origine : son toucher ouvre le flux du
/// contenu, l'appui long reste celui de l'hôte.
///
/// Elle se tait où la bulle tait ses aperçus de lien (`mountsLinkEmbeds`, texte
/// lu sur l'appareil seul, #11232) : une carte interroge le serveur.
struct QuotedContentLinkCard: View {
    let match: ContentLinkMatch
    let accentColor: String
    let isDark: Bool
    @Environment(\.mountsLinkEmbeds) private var mountsLinkEmbeds

    var body: some View {
        if mountsLinkEmbeds {
            ContentLinkCard(match: match, accentColor: accentColor, isDark: isDark, fallback: .nothing)
                .id(match)
                .frame(maxWidth: .infinity, alignment: .leading)
        }
    }
}
