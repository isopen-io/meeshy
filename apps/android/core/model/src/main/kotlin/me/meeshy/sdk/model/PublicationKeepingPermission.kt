package me.meeshy.sdk.model

/**
 * **La permission de garder une œuvre composée** (#22821, miroir de `KeepingPermission` d'iOS) : son auteur la donne à la
 * composition, et la change depuis le menu ⋯ de sa publication.
 */
object PublicationKeepingPermission {
    /** Fermé, comme sur iOS : d'une publication, le Kernel ne garde plus que le lien (#26059), donc ce réglage ne change rien. */
    const val IS_SERVED: Boolean = false

    /**
     * La coche du menu ⋯ s'offre à l'auteur seul, sur une œuvre à lui qui se compose : un média sans scène se garde déjà tel
     * quel, une republication suit la permission de l'original.
     */
    fun isOffered(post: ApiPost, viewerId: String?, isServed: Boolean = IS_SERVED): Boolean =
        isServed && !viewerId.isNullOrBlank() && post.author?.id == viewerId && post.repostOf == null &&
            !post.isRepostSourceUnavailable && !post.copiesEphemeralSource && post.storyEffects != null

    fun isOffered(story: StoryItem, isOwnStory: Boolean, isServed: Boolean = IS_SERVED): Boolean =
        isServed && isOwnStory && story.repostOfId == null && story.originalRepostOfId == null && !story.copiesAnotherOnesWork
}

/** La publication repartageait une source que la passerelle ne sert plus. */
val ApiPost.isRepostSourceUnavailable: Boolean get() = repostOf == null && !repostOfId.isNullOrBlank()
