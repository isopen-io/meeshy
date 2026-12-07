package me.meeshy.sdk.model.contentcard

import me.meeshy.sdk.model.deeplink.ContentLinkTarget

/**
 * Le lien de contenu que le TEXTE d'un post déplie en carte (#19331, contrat § 5.2) : celui de [ContentTextLink] — le
 * premier qui n'est pas le post lui-même ; aucun quand une vidéo intégrée tient déjà la place sous le texte (la façade
 * YouTube passe avant).
 */
object PostTextContentLink {
    fun target(urls: List<String>, embedsVideo: Boolean, postId: String): ContentLinkTarget? =
        if (embedsVideo) null else ContentTextLink.first(urls, excludedPostId = postId)?.target
}
