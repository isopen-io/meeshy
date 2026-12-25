package me.meeshy.sdk.model

/**
 * **La permission de garder le RENDU d'une œuvre composée** (#22821, miroir de `KeepingPermission` et de
 * `KernelRenderedKeep` d'iOS). Dans une scène, recadrage et coupe ne sont que des bornes : le fichier servi est la source
 * ENTIÈRE. Un autre que l'auteur ne garde donc que le rendu, et seulement si l'auteur l'a permis ; absente, elle est refusée.
 */
object PublicationKeepingPermission {
    /**
     * La coche du menu ⋯ s'offre à l'auteur seul, sur une œuvre à lui qui se compose : un média sans scène se garde déjà tel
     * quel, une republication suit la permission de l'original.
     */
    fun isOffered(post: ApiPost, viewerId: String?): Boolean =
        !viewerId.isNullOrBlank() && post.author?.id == viewerId && post.repostOf == null && !post.isRepostSourceUnavailable &&
            !post.copiesEphemeralSource && post.storyEffects != null

    fun isOffered(story: StoryItem, isOwnStory: Boolean): Boolean =
        isOwnStory && story.repostOfId == null && story.originalRepostOfId == null && !story.copiesAnotherOnesWork

    /** Une story repartagée montre l'œuvre de sa source : seule la permission de celle-ci compte. */
    fun allowsRendered(story: StoryItem): Boolean {
        if (story.copiesAnotherOnesWork) return false
        val sourceId = story.repostOfId ?: return story.originalRepostOfId == null && story.allowKeeping
        return (story.originalRepostOfId ?: sourceId) == sourceId && story.sourceAllowKeeping
    }
}

/**
 * L'œuvre dont le rendu peut se garder : la publication elle-même, ou la source d'un repartage NU, dont la permission est
 * celle de l'original. Une copie d'une source éphémère, une source retirée ou elle-même repartagée, une republication qui
 * porte ses propres fichiers : jamais.
 */
val ApiPost.renderedKeepWork: ApiPost?
    get() {
        if (isRepostSourceUnavailable || copiesEphemeralSource) return null
        val source = repostOf ?: return takeIf { it.allowKeeping && it.storyEffects != null }
        val bare = media.isNullOrEmpty() && storyEffects == null
        if (!source.allowKeeping || !bare || source.storyEffects == null) return null
        if (!source.originalRepostOfId.isNullOrBlank() || source.copiesEphemeralSource) return null
        return ApiPost(
            id = source.id,
            type = source.type,
            content = source.content,
            originalLanguage = source.originalLanguage,
            translations = source.translations,
            storyEffects = source.storyEffects,
            audioUrl = source.audioUrl,
            author = source.author,
            media = source.media,
            createdAt = source.createdAt,
            allowKeeping = true,
        )
    }

/**
 * **Ce qu'un geste « Ajouter au Kernel » a rendu** (#22821, miroir de `KernelRenderedKeep.permitted` d'iOS) : la publication
 * à relire au serveur juste avant de garder, et la règle qui dit si ce qu'il sert permet ENCORE de garder ce rendu.
 */
sealed interface RenderedKeepWork {
    val postId: String

    fun isPermittedBy(served: ApiPost): Boolean

    /** Un post ou un réel : l'œuvre permise doit être restée la même. */
    data class Publication(override val postId: String, val workId: String) : RenderedKeepWork {
        override fun isPermittedBy(served: ApiPost): Boolean = served.id == postId && served.renderedKeepWork?.id == workId
    }

    /** Une story, relue sous la permission servie. */
    data class Story(val item: StoryItem) : RenderedKeepWork {
        override val postId: String get() = item.id

        override fun isPermittedBy(served: ApiPost): Boolean = served.id == postId && PublicationKeepingPermission.allowsRendered(
            item.copy(
                allowKeeping = served.allowKeeping,
                sourceAllowKeeping = served.repostOf?.allowKeeping == true,
                copiesAnotherOnesWork = served.copiesEphemeralSource || served.repostOf?.copiesEphemeralSource == true || served.isRepostSourceUnavailable,
            ),
        )
    }
}

/** Le rendu que [ApiPost.renderedKeepWork] laisse garder ; `null` : aucun. */
val ApiPost.renderedKeep: RenderedKeepWork? get() = renderedKeepWork?.let { RenderedKeepWork.Publication(id, it.id) }
