package me.meeshy.sdk.model.contentcard

/**
 * **Le nombre de vues d'un contenu partagé ne se montre qu'à son AUTEUR** (#24747, directive porteur du 2026-12-19) :
 * sur la carte d'une story, d'un post ou d'un réel, le chiffre 👁 n'apparaît que si le lecteur est le propriétaire
 * ([ContentCard.ownerId]). Les autres compteurs restent. Sans auteur ou sans lecteur connu, rien ne se montre.
 */
object ContentCardViewsVisibility {

    fun shows(ownerId: String?, viewerId: String?): Boolean {
        val owner = ownerId?.takeIf { it.isNotBlank() } ?: return false
        return viewerId?.takeIf { it.isNotBlank() } == owner
    }
}
