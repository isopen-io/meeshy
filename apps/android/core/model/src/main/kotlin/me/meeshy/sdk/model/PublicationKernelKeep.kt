package me.meeshy.sdk.model

/** Un média de publication que le Kernel peut garder : son adresse servie et ce que la passerelle en dit. */
data class PublicationKeepMedia(
    val id: String,
    val url: String,
    val name: String? = null,
    /** Le type servi, ou sa seule nature (`image` suivi d'une étoile) quand la charge ne dit que cela. */
    val mimeType: String? = null,
    val width: Int? = null,
    val height: Int? = null,
    val durationMs: Long? = null,
    /** De qui vient le média, et de quand : l'œuvre dont les fichiers sont montrés. */
    val provenance: KeepProvenance? = null,
)

/**
 * **Ce qu'une publication offre au Kernel** (#24654, miroir de `PublicationKernelKeep` d'iOS) : ses médias gardables, et
 * celui que l'hôte AFFICHE quand il le sait. Une publication à plusieurs médias dont l'hôte connaît le média affiché
 * demande d'abord « toute la publication ou ce média » ; le texte n'est jamais gardé.
 */
data class PublicationKernelKeep(
    val postId: String,
    val whole: List<PublicationKeepMedia>,
    val shown: PublicationKeepMedia? = null,
) {
    enum class Choice { WHOLE, SHOWN }

    /** La place du média affiché parmi ceux de la publication, comptée depuis 1. */
    val shownPosition: Int? get() = shown?.let { whole.indexOf(it) }?.takeIf { it >= 0 }?.plus(1)

    val asksFirst: Boolean get() = whole.size > 1 && shown != null

    fun medias(choice: Choice): List<PublicationKeepMedia> = when (choice) {
        Choice.WHOLE -> whole
        Choice.SHOWN -> listOfNotNull(shown)
    }

    /** L'hôte montre [mediaId] ; inconnu ou absent, « ce média » n'existe pas. */
    fun showing(mediaId: String?): PublicationKernelKeep =
        copy(shown = whole.singleOrNull() ?: whole.firstOrNull { it.id == mediaId })

    companion object {
        /**
         * Les fichiers bruts de [post] peuvent-ils entrer dans le Kernel de [viewerId] ? Oui quand la publication est PROUVÉE
         * simple (des médias, aucune scène), ou quand le lecteur est l'auteur de l'ŒUVRE : dans une scène, recadrage et
         * coupe ne sont que des bornes, et le fichier servi est la source ENTIÈRE — ce que l'auteur a masqué y est. Un
         * repartage n'en est que l'enveloppe, même quand il porte sa propre copie. Tout doute ferme.
         */
        fun of(post: ApiPost, viewerId: String?, resolveUrl: (String) -> String = { it }): PublicationKernelKeep? {
            if (!post.isProvablyPlain && !isOwner(post.workAuthorId, viewerId)) return null
            val shown = post.media.orEmpty().ifEmpty { post.repostOf?.media.orEmpty() }
            return offering(post.id, shown, resolveUrl, KeepProvenance.of(post))
        }

        /** La même loi pour une publication CITÉE, montrée dans la carte d'un autre. */
        fun of(quoted: ApiRepostOf, viewerId: String?, resolveUrl: (String) -> String = { it }): PublicationKernelKeep? {
            val owner = quoted.author?.id?.takeIf { quoted.originalRepostOfId.isNullOrBlank() && !quoted.copiesEphemeralSource }
            if (!quoted.isProvablyPlain && !isOwner(owner, viewerId)) return null
            return offering(quoted.id, quoted.media.orEmpty(), resolveUrl, KeepProvenance.of(quoted))
        }

        /**
         * Une story est une scène : seul son auteur garde ses fichiers. Une story repartagée se range chez celui qui repartage
         * mais montre les médias de la SOURCE — elle ne se garde donc jamais, pas plus que la copie d'une story d'un autre.
         */
        fun of(
            story: StoryItem,
            isOwnStory: Boolean,
            authorName: String? = null,
            resolveUrl: (String) -> String = { it },
        ): PublicationKernelKeep? {
            if (!isOwnStory || story.repostOfId != null || story.originalRepostOfId != null || story.copiesAnotherOnesWork) return null
            val medias = story.media.mapNotNull { media ->
                media.url?.takeIf { it.isNotBlank() }?.let { url ->
                    PublicationKeepMedia(
                        id = media.id, url = resolveUrl(url), name = media.fileName?.takeIf { it.isNotBlank() }, mimeType = media.type.keepKind,
                        width = media.width, height = media.height, durationMs = media.duration?.let { it * MILLIS_PER_SECOND },
                        provenance = KeepProvenance.of(story, authorName),
                    )
                }
            }
            return offering(story.id, medias)
        }

        private fun offering(
            id: String,
            served: List<ApiPostMedia>,
            resolveUrl: (String) -> String,
            provenance: KeepProvenance?,
        ): PublicationKernelKeep? =
            offering(
                id,
                served.sortedBy { it.order ?: Int.MAX_VALUE }.mapNotNull { media ->
                    media.fileUrl?.takeIf { it.isNotBlank() }?.let { url ->
                        PublicationKeepMedia(
                            id = media.id, url = resolveUrl(url), name = (media.originalName ?: media.fileName)?.takeIf { it.isNotBlank() },
                            mimeType = media.mimeType, width = media.width, height = media.height, durationMs = media.duration?.toLong(),
                            provenance = provenance,
                        )
                    }
                },
            )

        private fun offering(id: String, medias: List<PublicationKeepMedia>): PublicationKernelKeep? =
            medias.takeIf { it.isNotEmpty() }?.let { PublicationKernelKeep(id, it, it.singleOrNull()) }

        private fun isOwner(owner: String?, viewerId: String?): Boolean = !viewerId.isNullOrBlank() && owner == viewerId

        private const val MILLIS_PER_SECOND = 1000L
    }
}

/** La publication repartageait une source que la passerelle ne sert plus. */
val ApiPost.isRepostSourceUnavailable: Boolean get() = repostOf == null && !repostOfId.isNullOrBlank()

/** Les fichiers montrés sont ceux de la source : l'enveloppe n'en porte aucun à elle. */
internal val ApiPost.showsTheRepostFiles: Boolean get() = media.isNullOrEmpty() && repostOf != null

/**
 * La preuve POSITIVE qu'aucune scène ne se cache dans la publication ni dans sa source. Une copie d'une source éphémère n'en
 * donne aucune : ce qu'elle recopie, seule sa source le disait.
 */
private val ApiPost.isProvablyPlain: Boolean
    get() = !isRepostSourceUnavailable && !copiesEphemeralSource && storyEffects == null && !isSceneType(type) &&
        repostOf?.isProvablyPlain != false

private val ApiRepostOf.isProvablyPlain: Boolean get() = !copiesEphemeralSource && storyEffects == null && !isSceneType(type)

/**
 * L'auteur des FICHIERS que la publication montre, `null` quand on ne peut pas le dire. Un repartage qui porte des médias à
 * lui montre les siens à côté de l'œuvre de la source : deux auteurs sont en jeu, seul un auteur unique ouvre l'entrée.
 */
private val ApiPost.workAuthorId: String?
    get() {
        if (isRepostSourceUnavailable || copiesEphemeralSource) return null
        val source = repostOf ?: return author?.id
        if (!source.originalRepostOfId.isNullOrBlank() || source.copiesEphemeralSource) return null
        val sourceAuthor = source.author?.id
        return if (showsTheRepostFiles) sourceAuthor else author?.id?.takeIf { it == sourceAuthor }
    }

private fun isSceneType(type: String?): Boolean = type.orEmpty().uppercase() in setOf("STORY", "STATUS")

private val FeedMediaType.keepKind: String?
    get() = when (this) {
        FeedMediaType.IMAGE -> "image/*"
        FeedMediaType.VIDEO -> "video/*"
        FeedMediaType.AUDIO -> "audio/*"
        else -> null
    }
