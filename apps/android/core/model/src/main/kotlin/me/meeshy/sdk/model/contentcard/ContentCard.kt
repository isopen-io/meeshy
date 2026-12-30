package me.meeshy.sdk.model.contentcard

import me.meeshy.sdk.lang.LanguageResolver
import me.meeshy.sdk.model.ApiAuthor
import me.meeshy.sdk.model.ApiPost
import me.meeshy.sdk.model.ApiPostMedia
import me.meeshy.sdk.model.ApiRepostOf
import me.meeshy.sdk.model.PostType
import me.meeshy.sdk.model.StoryEffects
import me.meeshy.sdk.model.StoryItem
import me.meeshy.sdk.model.displayContent
import me.meeshy.sdk.model.media.AudioPresentation
import me.meeshy.sdk.model.postTypeFromWire
import me.meeshy.sdk.model.rendering

/**
 * **La carte VIVANTE d'un contenu Meeshy (#19331)**, telle que la bulle et le texte d'un post la montrent : le post
 * que le lecteur a le droit de lire, projeté une fois ([ContentCardProjection]). Les adresses de média restent des
 * CLÉS : l'écran les résout par sa base de média, comme toute autre image.
 */
data class ContentCard(
    /** Le post que le lien désigne, et que le toucher ouvre. */
    val postId: String,
    /** Son genre : la pastille, le libellé dit et la destination du toucher. */
    val type: PostType,
    val author: ContentCardAuthor,
    /** Servi par le Prisme du lecteur ; vide quand le contenu n'a pas de texte. */
    val text: String,
    val moodEmoji: String?,
    val media: ContentCardMedia?,
    val stats: ContentCardStats,
    val createdAtIso: String?,
    /** Ce que le bloc visuel montre (#20233) : diaporama, image de garde, son, scène composée, ou rien. */
    val visual: ContentCardVisual = ContentCardVisual.None,
    /** Le contenu qui porte la scène dessinée : le post, ou l'original d'une republication nue ; `null` sans scène. */
    val sceneCarrierId: String? = null,
    /** Les scènes prêtes pour le player, une par page, posées par le service ([ContentCardScene]) ; `null` sans scène. */
    val scene: ContentCardScene? = null,
    /** L'auteur du contenu LIÉ (le républicateur d'une republication nue) : ses vues ouvrent ses spectateurs (#21165). */
    val ownerId: String? = null,
    /**
     * La graine du visuel Imager d'une face sans média, tirée de l'identifiant du contenu MONTRÉ — l'original d'une
     * republication nue —, jamais de son texte (#21165, #21166).
     */
    val imagerSeed: PublicationVisualSeed = PublicationVisualSeed.of(postId),
    /** L'original et les traductions du texte, avec la langue servie (#21338). */
    val textVersions: ContentCardTextVersions = ContentCardTextVersions.None,
    /** Tout le monde peut le lire, l'original d'une republication compris : la seule audience qu'une image emporte (#26088). */
    val isPublic: Boolean = false,
) {
    /**
     * Le texte de la zone du bas : dans la langue choisie sur les drapeaux du MESSAGE qui porte la carte quand le
     * contenu l'a, sinon celui que le Prisme du lecteur a servi (#21338, retour du porteur du 2026-12-02).
     */
    fun textIn(language: String?): String = language?.let(textVersions::text) ?: text

    /** Le bloc visuel est une image, un diaporama ou une scène : la pastille du genre se pose dessus. */
    val hasPicture: Boolean get() = visual !is ContentCardVisual.None && visual !is ContentCardVisual.Sound

    /** Trois lignes de texte, deux sous un bloc visuel. */
    val textMaxLines: Int get() = if (visual is ContentCardVisual.None) TEXT_LINES else TEXT_LINES_UNDER_MEDIA

    private companion object {
        const val TEXT_LINES = 3
        const val TEXT_LINES_UNDER_MEDIA = 2
    }
}

/** L'auteur : son nom affiché, sinon `@pseudo`. */
data class ContentCardAuthor(val id: String?, val name: String, val avatarUrl: String?)

/** Les compteurs : les vues pour tout lecteur, et les favoris (le seul compteur d'enregistrements), avec l'état du lecteur. */
data class ContentCardStats(
    val views: Int,
    val likes: Int,
    val comments: Int,
    val bookmarks: Int,
    val isBookmarkedByMe: Boolean,
    /** Le j'aime du lecteur sur le contenu LIÉ, cerné d'un liseré à l'accent sur la face (#21165) ; absent = faux. */
    val isLikedByMe: Boolean = false,
    /** Vu, pas vu, ou `null` quand la passerelle ne dit rien — aucun liseré, aucune affirmation (#21165). */
    val isViewedByMe: Boolean? = null,
)

/**
 * Ce que le player de scène reçoit pour dessiner la carte : une scène par page du document, avec ses seules pièces, et
 * l'accent de l'auteur qui sert de sol à une scène sans fond déclaré.
 */
data class ContentCardScene(val items: List<StoryItem>, val accentHex: String)

/** Un média VISUEL : sa vignette, son cadre, sa durée de vidéo, et combien d'autres le suivent. */
data class ContentCardMedia(
    val imageUrl: String?,
    val thumbHash: String?,
    val isVideo: Boolean,
    val durationSeconds: Int?,
    /** Largeur sur hauteur du cadre. */
    val aspectRatio: Float,
    val maxHeightDp: Int,
    /** Les médias visuels en plus du premier (« +N ») ; zéro pour une page de diaporama. */
    val extraCount: Int,
    /** L'identité du média servi (`PostMedia.id`) — celle qu'un objet de scène désigne par `postMediaId`. */
    val id: String = "",
)

/**
 * Le post servi → la carte. Le texte descend le Prisme du lecteur par [displayContent] (la descente unique des posts,
 * jamais une nouvelle boucle). Une republication SANS texte ni média propres montre l'original — son auteur, son texte,
 * son média, sa date — et garde son identité et ses compteurs : c'est elle que le lien désigne et que le toucher ouvre.
 */
object ContentCardProjection {
    private const val MIN_ASPECT = 4f / 5f
    private const val MAX_ASPECT = 16f / 9f
    private const val UNKNOWN_ASPECT = 4f / 3f
    private const val PORTRAIT_ASPECT = 9f / 16f
    private const val MAX_HEIGHT_DP = 350
    private const val PORTRAIT_MAX_HEIGHT_DP = 420
    private const val MILLIS_PER_SECOND = 1000
    private const val PUBLIC = "PUBLIC"
    private const val BACKGROUND_SOUND_SUFFIX = "-audio"

    private object NoPreferences : LanguageResolver.ContentLanguagePreferences {
        override val systemLanguage: String? = null
        override val regionalLanguage: String? = null
        override val customDestinationLanguage: String? = null
    }

    /** [linkType] : le genre que l'adresse annonçait, quand le post servi ne dit pas le sien. */
    fun of(post: ApiPost, prefs: LanguageResolver.ContentLanguagePreferences?, linkType: PostType?): ContentCard {
        val reader = prefs ?: NoPreferences
        val type = postTypeFromWire(post.type) ?: linkType ?: PostType.POST
        val original = post.repostOf?.takeIf { post.content.isNullOrBlank() && post.media.isNullOrEmpty() }
        val shownType = original?.let { postTypeFromWire(it.type) } ?: type
        val shownMedia = original?.media ?: post.media.orEmpty()
        val portrait = shownType == PostType.REEL || shownType == PostType.STORY
        val scenes = scenesOf(original?.storyEffects ?: post.storyEffects)
        val sound = if (original != null) soundOf(original.id, shownMedia, original.audioUrl, null) else soundOf(post.id, shownMedia, post.audioUrl, post.audioDuration)
        val pages = shownMedia.filter(::isVisual).map { pageOf(it, portrait) }
        val servedText = (original?.displayContent(reader) ?: post.displayContent(reader)).trim()
        return ContentCard(
            postId = post.id,
            type = type,
            author = authorOf(original?.author ?: post.author),
            text = servedText,
            moodEmoji = (if (original != null) original.moodEmoji else post.moodEmoji)?.takeIf { it.isNotBlank() },
            media = mediaOf(shownMedia, portrait = portrait),
            stats = ContentCardStats(
                views = post.viewCount.counted(),
                likes = post.likeCount.counted(),
                comments = post.commentCount.counted(),
                bookmarks = post.bookmarkCount.counted(),
                isBookmarkedByMe = post.isBookmarkedByMe == true,
                isLikedByMe = post.isLikedByMe == true,
                isViewedByMe = post.isViewedByMe,
            ),
            createdAtIso = original.dateOr(post),
            visual = ContentCardVisualRule.of(pages, sound, scenes),
            sceneCarrierId = if (scenes.isEmpty()) null else original?.id ?: post.id,
            ownerId = post.author?.id,
            imagerSeed = PublicationVisualSeed.of(original?.id ?: post.id),
            textVersions = if (original != null) {
                ContentCardTextVersions.of(original.content, original.originalLanguage, original.translations, servedText)
            } else {
                ContentCardTextVersions.of(post.content, post.originalLanguage, post.translations, servedText)
            },
            isPublic = isPublic(post.visibility) && (post.repostOf?.visibility?.let(::isPublic) ?: true),
        )
    }

    /** Les scènes du document, aplaties une à une ; une scène seule est déjà la projection plate de `storyEffects`. */
    private fun scenesOf(effects: StoryEffects?): List<StoryEffects> {
        effects ?: return emptyList()
        val canvas = effects.canvas ?: return listOf(effects)
        return canvas.scenes.indices.map { StoryEffects.rendering(canvas, it) }.ifEmpty { listOf(effects) }
    }

    /** Le premier média audio du contenu, sinon son son de fond (`audioUrl`) ; les durées servies sont en millisecondes. */
    private fun soundOf(contentId: String, items: List<ApiPostMedia>, audioUrl: String?, audioDurationMs: Int?): ContentCardVisual.Sound? {
        items.firstOrNull { it.mimeType.isAudio() && !it.fileUrl.isNullOrBlank() }?.let { audio ->
            val presentation = AudioPresentation.of(audio.audioKind)
            return ContentCardVisual.Sound(
                attachmentId = audio.id,
                url = audio.fileUrl.orEmpty().trim(),
                durationSeconds = audio.duration?.takeIf { it >= 0 }?.let { it / MILLIS_PER_SECOND },
                presentation = presentation,
                title = presentation.shownName(audio.originalName ?: audio.fileName),
            )
        }
        val url = audioUrl?.trim()?.takeIf { it.isNotEmpty() } ?: return null
        return ContentCardVisual.Sound("$contentId$BACKGROUND_SOUND_SUFFIX", url, audioDurationMs?.takeIf { it >= 0 }?.let { it / MILLIS_PER_SECOND })
    }

    /** Une page de diaporama : le média dans son propre cadre, sans « +N ». */
    private fun pageOf(item: ApiPostMedia, portrait: Boolean): ContentCardMedia =
        checkNotNull(mediaOf(listOf(item), portrait)) { "un média visuel donne toujours une page" }

    private fun ApiRepostOf?.dateOr(post: ApiPost): String? = if (this != null) createdAt else post.createdAt

    private fun authorOf(author: ApiAuthor?): ContentCardAuthor {
        val name = author?.displayName?.trim()?.takeIf { it.isNotEmpty() }
            ?: author?.username?.trim()?.takeIf { it.isNotEmpty() }?.let { "@$it" }
            ?: ""
        return ContentCardAuthor(id = author?.id, name = name, avatarUrl = author?.avatar?.takeIf { it.isNotBlank() })
    }

    private fun mediaOf(items: List<ApiPostMedia>, portrait: Boolean): ContentCardMedia? {
        val visual = items.filter(::isVisual)
        val first = visual.firstOrNull() ?: return null
        val isVideo = first.mimeType.isVideo()
        val thumbnail = first.thumbnailUrl?.takeIf { it.isNotBlank() }
        return ContentCardMedia(
            imageUrl = if (isVideo) thumbnail else thumbnail ?: first.fileUrl?.takeIf { it.isNotBlank() },
            thumbHash = first.thumbHash?.takeIf { it.isNotBlank() },
            isVideo = isVideo,
            durationSeconds = first.duration?.takeIf { isVideo && it >= 0 }?.let { it / MILLIS_PER_SECOND },
            aspectRatio = if (portrait) PORTRAIT_ASPECT else aspectOf(first),
            maxHeightDp = if (portrait) PORTRAIT_MAX_HEIGHT_DP else MAX_HEIGHT_DP,
            extraCount = visual.size - 1,
            id = first.id,
        )
    }

    private fun aspectOf(media: ApiPostMedia): Float {
        val width = media.width?.takeIf { it > 0 } ?: return UNKNOWN_ASPECT
        val height = media.height?.takeIf { it > 0 } ?: return UNKNOWN_ASPECT
        return (width.toFloat() / height).coerceIn(MIN_ASPECT, MAX_ASPECT)
    }

    /** Une image, une vidéo — ou un média ancien sans type qui a une adresse, lu comme une image. Jamais un son ni un document. */
    private fun isVisual(media: ApiPostMedia): Boolean {
        val mime = media.mimeType?.trim()?.lowercase()
        if (mime.isNullOrEmpty()) return !media.thumbnailUrl.isNullOrBlank() || !media.fileUrl.isNullOrBlank()
        return mime.startsWith("image/") || mime.startsWith("video/")
    }

    private fun String?.isVideo(): Boolean = this?.trim()?.lowercase()?.startsWith("video/") == true

    private fun String?.isAudio(): Boolean = this?.trim()?.lowercase()?.startsWith("audio/") == true

    private fun isPublic(visibility: String?): Boolean = visibility.equals(PUBLIC, ignoreCase = true)

    private fun Int?.counted(): Int = (this ?: 0).coerceAtLeast(0)
}
