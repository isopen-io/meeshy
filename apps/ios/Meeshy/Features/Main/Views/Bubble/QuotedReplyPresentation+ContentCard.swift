import Foundation
import MeeshySDK

// MARK: - La CARTE du contenu cité

/// **Répondre à un message-carte montre la carte, la réponse dessous** — comme
/// une image ou une vidéo citée.
///
/// Un message qui porte le lien d'un post, d'un réel, d'une story ou d'une
/// humeur Meeshy se rend en carte vivante (#19332), son lien retiré du texte
/// (#21306). Sa citation, elle, ne montrait que ce texte : le lien brut, ou la
/// phrase « 🔗 Réel de X : » qui l'annonçait. La citation rend désormais la
/// MÊME carte, sous l'auteur, à la place où une image citée pose sa vignette,
/// et son texte perd le lien comme la bulle d'origine.
///
/// La règle vit ici, UNE fois, pour les peaux qui la rendent. Elle tranche la
/// protection d'abord, comme `mediaFace(for:)` : une citation dont le texte
/// est un placeholder de protection (vue unique, flou, chiffré) n'a pas de
/// lien à lire ; une story, une humeur ou un auteur sans compte n'en ont
/// jamais. Un média cité garde sa face : la carte ne s'empile pas sur elle.
nonisolated extension QuotedReplyPresentation {

    /// Le contenu Meeshy que la citation montre en carte, ou `nil`.
    static func contentCard(for reference: ReplyReference) -> ContentLinkMatch? {
        guard !reference.isStoryReply,
              reference.moodEmoji == nil,
              !reference.quotedMediaIsProtected,
              reference.authorIsAnonymous != true,
              mediaFace(for: reference) == nil,
              !reference.previewText.isEmpty
        else { return nil }
        return ContentLinkMatch.first(among: LinkPreviewFetcher.urls(in: reference.previewText))
    }

    /// Le texte cité tel que la bulle d'origine l'affiche : sans le lien que
    /// la carte remplace. Inchangé sans carte.
    static func displayedPreviewText(for reference: ReplyReference) -> String {
        guard let card = contentCard(for: reference) else { return reference.previewText }
        return ContentLinkDisplayText.hiding(card.url, in: reference.previewText)
    }

    /// La ligne que TOUTE peau écrit après « Alice : » : le texte cité ; sans texte, l'emoji d'une humeur, sinon le genre
    /// de la pièce (« Photo », « PDF »), jamais rien (#6122). Vide sous une carte, qui dit déjà le contenu.
    static func previewLine(for reference: ReplyReference) -> String {
        let shown = displayedPreviewText(for: reference)
        guard shown.isEmpty, contentCard(for: reference) == nil else { return shown }
        return reference.moodEmoji
            ?? BubbleQuotedReply.resolveAttachmentKind(reference.attachmentType)?.shortLabel
            ?? String(localized: "bubble.reply.media", defaultValue: "Médias", bundle: .main)
    }
}
