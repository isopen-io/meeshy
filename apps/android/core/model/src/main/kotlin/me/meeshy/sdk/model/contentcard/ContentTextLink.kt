package me.meeshy.sdk.model.contentcard

import me.meeshy.sdk.model.deeplink.ContentLinkTarget
import me.meeshy.sdk.model.text.LinkDisplay
import me.meeshy.sdk.model.text.LinkDisplayLaw
import me.meeshy.sdk.model.text.WrittenLink

/**
 * **Le lien de contenu qu'un TEXTE déplie en carte, et ce texte lu sans lui** (#19331, #19363 ; décision porteur
 * #21305 : la carte remplace le lien). Une loi pour le texte d'un post ([PostTextContentLink]) et pour la légende d'une
 * story ou d'un réel : le premier lien qui désigne un contenu Meeshy, jamais le contenu qui porte le texte (un contenu
 * qui se cite ne montre pas sa propre carte). Un lien suivi qui se résoudrait vers ce contenu est écarté à l'affichage,
 * une fois sa cible connue.
 */
data class ContentTextLink(val url: String, val target: ContentLinkTarget) {

    /** Le texte AFFICHÉ : sans l'adresse que la carte montre, ni la phrase « 🔗 … : » qui l'annonçait. */
    fun shownText(text: String): String = ContentLinkDisplayText.hiding(url, text)

    /**
     * L'adresse quand la carte ne peut pas la remplacer, lue et ouverte comme le texte l'aurait fait : par
     * [LinkDisplayLaw] — une adresse suivie se lit `m+<jeton>` et s'ouvre par `/l/<jeton>`, jamais en direct.
     */
    fun display(trackedLinks: Map<String, String>?): LinkDisplay =
        LinkDisplayLaw.resolve(WrittenLink.Bare(url, url), trackedLinks)

    /** La cible que l'ouverture de la carte remet : le lien suivi de l'adresse quand l'auteur en a un, pour que le clic compte. */
    fun openedTarget(trackedLinks: Map<String, String>?): ContentLinkTarget =
        trackedLinks?.get(url)?.takeIf(LinkDisplayLaw::isTrackingToken)?.let(ContentLinkTarget::Tracked) ?: target

    private fun designates(postId: String?): Boolean =
        postId != null && target is ContentLinkTarget.Content && target.postId.equals(postId, ignoreCase = true)

    companion object {
        /** [urls] : les adresses du texte, dans l'ordre ; [excludedPostId] : le contenu qui porte ce texte. */
        fun first(urls: List<String>, excludedPostId: String?): ContentTextLink? =
            urls.asSequence()
                .mapNotNull { url -> ContentLinkTarget.of(url)?.let { ContentTextLink(url, it) } }
                .firstOrNull { link -> !link.designates(excludedPostId) }
    }
}
