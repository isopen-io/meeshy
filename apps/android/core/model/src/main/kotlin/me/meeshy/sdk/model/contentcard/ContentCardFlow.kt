package me.meeshy.sdk.model.contentcard

import me.meeshy.sdk.model.PostType

/**
 * **Toucher la carte ouvre le FLUX, jamais le détail** (#21338, parapluie #21305 ; iOS `ContentCardFlow`) : un contenu
 * se relit là où il vit, entouré des autres.
 */
sealed interface ContentCardFlow {
    /** Le Feed, positionné sur ce post. */
    data class Feed(val postId: String) : ContentCardFlow

    /** Le lecteur de réels, sur ce réel. */
    data class Reels(val postId: String) : ContentCardFlow

    /**
     * Le lecteur de stories, sur cette story : dans le groupe de son auteur quand il est servi, sinon ouvert par l'id de
     * la story seule, l'auteur se déduisant du plateau ou de sa relecture (#22630, iOS `.stories(postId:)`).
     */
    data class Stories(val authorId: String?, val postId: String) : ContentCardFlow

    /** L'écran de l'humeur. */
    data class Mood(val postId: String) : ContentCardFlow

    companion object {
        fun destination(type: PostType, postId: String, authorId: String?): ContentCardFlow = when (type) {
            PostType.POST -> Feed(postId)
            PostType.REEL -> Reels(postId)
            PostType.STATUS -> Mood(postId)
            PostType.STORY -> Stories(authorId?.takeIf { it.isNotBlank() }, postId)
        }
    }
}

/**
 * **Le Feed positionné sur un post** (iOS `FeedFocus`) : le post visé prend place dans le fil s'il n'y est pas encore —
 * en tête, là où le lecteur arrive —, sans jamais être doublé ni déplacer ceux qui y sont.
 */
object FeedFocus {
    fun <T> placing(focused: T?, posts: List<T>, id: (T) -> String): List<T> {
        focused ?: return posts
        val focusedId = id(focused)
        return if (posts.any { id(it) == focusedId }) posts else listOf(focused) + posts
    }
}
