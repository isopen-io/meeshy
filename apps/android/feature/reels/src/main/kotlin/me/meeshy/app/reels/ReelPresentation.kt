package me.meeshy.app.reels

import me.meeshy.app.feed.SocialTexts
import me.meeshy.app.feed.SocialTranslationRow
import me.meeshy.app.feed.versionOf
import me.meeshy.app.feed.voice
import me.meeshy.sdk.lang.displayed
import me.meeshy.sdk.translation.TranslatableContent
import me.meeshy.sdk.translation.TranslationRequest
import me.meeshy.sdk.model.trackedLinkMap
import me.meeshy.sdk.translation.TranslationDisplay.ContentKind
import me.meeshy.sdk.util.resolveMediaUrl
import me.meeshy.sdk.util.resolveServedImageUrl
import me.meeshy.sdk.model.ApiPost
import me.meeshy.sdk.model.commentsClosed
import me.meeshy.sdk.model.ApiRepostOf
import me.meeshy.sdk.model.ApiPostMedia
import me.meeshy.sdk.model.fullscreen.MediaChromeBackdrop
import me.meeshy.sdk.model.displayContent
import me.meeshy.sdk.model.PublicationKeepingPermission
import me.meeshy.sdk.model.KernelLinkMark
import me.meeshy.sdk.model.ReelMediaLayout
import me.meeshy.sdk.model.FeedMedia
import me.meeshy.sdk.model.FeedMediaType
import me.meeshy.sdk.model.SizedImage
import me.meeshy.sdk.model.SocialAudioSurface
import me.meeshy.sdk.model.servedAudioUrl
import me.meeshy.sdk.lang.ReaderPrism
import me.meeshy.sdk.lang.LanguageResolver
import me.meeshy.app.stories.StorySlideView
import me.meeshy.sdk.model.StoryItem

/** A single reel ready to render: a playable video + its author/caption/counters. */
data class ReelPresentation(
    val id: String,
    /** The URL the player streams: the video, else the audio track; null for an images-only reel. */
    val videoUrl: String?,
    val posterUrl: String?,
    /** Le ThumbHash du média affiché (iOS `FeedMedia.thumbHash`) : le fond instantané d'une page vidéo. */
    val posterThumbHash: String? = null,
    /** Which surface renders the reel's media (video / images / audio / images + audio). */
    val layout: ReelMediaLayout = ReelMediaLayout.Empty,
    /** Resolved image URLs, in order — the slides of an image reel or the backdrop of an audio one. */
    val imageUrls: List<String> = emptyList(),
    /** Celles de [imageUrls] que la passerelle sert aussi en variantes (#26656). */
    val sizedPhotos: List<SizedImage> = emptyList(),
    val audioUrl: String? = null,
    val username: String? = null,
    val authorId: String?,
    val authorName: String?,
    val authorAvatarUrl: String?,
    /** The caption in the reader's language (Prisme), or the original when none is preferred. */
    val caption: String?,
    val captionOriginal: String? = null,
    /** Sa légende et sa voix, telles que servies : ce qui se lit dans une autre langue. */
    val texts: SocialTexts? = null,
    /** `adresse écrite -> jeton` servi avec la légende : l'adresse s'ouvre par le lien suivi. */
    val trackedLinks: Map<String, String> = emptyMap(),
    val createdAtIso: String? = null,
    /** Compteurs de portée : servis par la passerelle à l'auteur seul. */
    val viewCount: Int = 0,
    val impressionCount: Int = 0,
    val likeCount: Int,
    val isLiked: Boolean,
    val commentCount: Int,
    val repostCount: Int,
    /** Le lecteur a republié ce réel — servi par la passerelle, ou posé au geste en attendant sa réponse (#14456). */
    val isReposted: Boolean = false,
    /** Le réel que celui-ci republie : « Republier » vise l'original (iOS `originalRepostOfId ?? repostOfId ?? id`). */
    val repostOf: ApiRepostOf? = null,
    val isBookmarked: Boolean,
    val bookmarkCount: Int,
    /** Les envois du réel (iOS `reel.shareCount`), compte d'« Envoyer » au rail. */
    val shareCount: Int = 0,
    /**
     * La scène que ce réel REJOUE (iOS `reelSceneDocument`) : la même projection que le lecteur de stories.
     * Quand elle existe, le fichier média du post n'en est que le fond ou le son — jamais un second lecteur.
     */
    val scene: StorySlideView? = null,
    /** Ce que « Enregistrer », « Partager » et « Imager » rendent (#13896) : la charge servie et la scène qu'elle peint. */
    val export: Pair<StoryItem, StorySlideView>? = null,
    /** Le média dont la luminance commande la teinte des glyphes du rail (iOS `MediaChromeScheme`) ; `null` : glyphes blancs. */
    val backdrop: MediaChromeBackdrop? = null,
    /** Les commentaires de CE réel sont fermés (#16541) : le menu offre « Réactiver ». */
    val commentsDisabled: Boolean = false,
    /** Fermés par ce réel ou par celui qu'il republie : la feuille se lit, son composeur cède la place au bandeau. */
    val commentsClosed: Boolean = false,
    /** Mon œuvre composée porte la coche « Autoriser à garder dans le Kernel » (#22821), avec l'état servi. */
    val offersKeepingPermission: Boolean = false,
    val allowsKeeping: Boolean = false,
    /** L'audience servie : d'elle partent les niveaux que la modération peut donner (#26974). */
    val visibility: String? = null,
) {
    /** La photo servie sous [url], avec ses variantes s'il y en a ; sinon l'original seul. */
    fun photo(url: String): SizedImage = sizedPhotos.firstOrNull { it.original == url } ?: SizedImage(url)

    /** Le lien que « Ajouter au Kernel » garde du réel (#26059), sa légende dans la version lue. */
    val kernelMark: KernelLinkMark? get() = KernelLinkMark.publication(id, "REEL", authorName, caption)

    /** Le réel après un geste sur ses commentaires : la fermeture héritée de la source reste. */
    fun withCommentsDisabled(disabled: Boolean): ReelPresentation =
        copy(commentsDisabled = disabled, commentsClosed = disabled || repostOf?.commentsDisabled == true)
}

/** Ce réel dans la version lue : sa légende, et sa voix quand il n'est qu'un son. */
internal fun ReelPresentation.reading(row: SocialTranslationRow?): ReelPresentation {
    if (row == null) return this
    val voice = row.voice()
    return copy(
        caption = row.versionOf(TranslationRequest.Kind.POST, id)?.text ?: caption,
        audioUrl = voice ?: audioUrl,
        videoUrl = if (voice != null && videoUrl == audioUrl) voice else videoUrl,
    )
}

object ReelBuilder {

    /**
     * Maps reel posts to presentations, keeping only those typed `REEL` (mirrors iOS
     * `FeedPost.isReel` / `FeedPost.reels(from:)` — the product rule only ever classifies
     * a video ≥ 3s as a reel; an ordinary POST carrying a video stays a POST) with a
     * playable video media. Mirrors the Feed's URL resolution ([mediaBaseUrl] = the
     * gateway host).
     */
    fun build(
        posts: List<ApiPost>,
        mediaBaseUrl: String?,
        preferences: LanguageResolver.ContentLanguagePreferences? = null,
        viewerId: String? = null,
    ): List<ReelPresentation> =
        posts.asSequence()
            .filter { it.type?.uppercase() == "REEL" }
            .mapNotNull { post ->
                val feedMedia = post.media.orEmpty()
                    .sortedBy { it.order ?: Int.MAX_VALUE }
                    .mapNotNull { it.toReelMedia() }
                val layout = ReelMediaLayout.resolve(feedMedia)
                val scene = ReelScene.project(post, mediaBaseUrl, preferences)
                if (layout is ReelMediaLayout.Empty && scene == null) return@mapNotNull null
                val resolve = { url: String -> resolveMediaUrl(url, mediaBaseUrl) }
                val images = feedMedia.filter { it.type == FeedMediaType.IMAGE && it.url != null }
                val audioMedia = post.media.orEmpty().sortedBy { it.order ?: Int.MAX_VALUE }
                    .firstOrNull { it.mimeType.orEmpty().startsWith("audio/") && !it.fileUrl.isNullOrBlank() }
                val audio = audioMedia?.servedAudioUrl(
                    surface = SocialAudioSurface.REEL,
                    carrierLanguage = post.originalLanguage,
                    preferredLanguages = ReaderPrism.displayed(preferences, ContentKind.VOICE),
                    resolveUrl = resolve,
                )
                val video = (layout as? ReelMediaLayout.Video)?.media
                ReelPresentation(
                    id = post.id,
                    videoUrl = if (scene != null) null else video?.url?.let(resolve) ?: audio,
                    posterUrl = (video?.thumbnailUrl ?: feedMedia.firstOrNull()?.thumbnailUrl)?.let(resolve),
                    posterThumbHash = (video?.thumbHash ?: feedMedia.firstOrNull()?.thumbHash)?.takeIf { it.isNotBlank() },
                    layout = layout,
                    imageUrls = images.mapNotNull { it.url?.let(resolve) },
                    sizedPhotos = post.media.orEmpty().mapNotNull { it.toSizedPhoto(resolve) },
                    audioUrl = audio,
                    username = post.author?.username?.takeIf { it.isNotBlank() },
                    authorId = post.author?.id,
                    authorName = (post.author?.displayName ?: post.author?.username)
                        ?.takeIf { it.isNotBlank() },
                    authorAvatarUrl = resolveServedImageUrl(post.author?.avatar, mediaBaseUrl),
                    caption = (preferences?.let(post::displayContent) ?: post.content)?.takeIf { it.isNotBlank() },
                    captionOriginal = post.content?.takeIf { it.isNotBlank() },
                    texts = SocialTexts.of(TranslatableContent.of(post), post.media, mediaBaseUrl),
                    trackedLinks = post.trackedLinkMap,
                    createdAtIso = post.createdAt,
                    viewCount = post.viewCount ?: 0,
                    impressionCount = post.impressionCount ?: 0,
                    likeCount = post.likeCount ?: 0,
                    isLiked = post.isLikedByMe == true,
                    commentCount = post.commentCount ?: 0,
                    repostCount = post.repostCount ?: 0,
                    isReposted = post.isRepostedByMe == true,
                    repostOf = post.repostOf,
                    isBookmarked = post.isBookmarkedByMe == true,
                    bookmarkCount = post.bookmarkCount ?: 0,
                    shareCount = post.shareCount ?: 0,
                    scene = scene,
                    export = ReelScene.export(post, scene, layout, mediaBaseUrl, preferences),
                    backdrop = post.media.orEmpty().sortedBy { it.order ?: Int.MAX_VALUE }.firstNotNullOfOrNull { MediaChromeBackdrop.postMedia(it) },
                    commentsDisabled = post.commentsDisabled,
                    commentsClosed = post.commentsClosed,
                    offersKeepingPermission = PublicationKeepingPermission.isOffered(post, viewerId),
                    allowsKeeping = post.allowKeeping,
                    visibility = post.visibility,
                )
            }
            .toList()

    /**
     * Moves the reel matching [seedId] to the front of [reels], preserving the
     * relative order of the rest — the cold-start cache seed (§ ReelsViewModel.load)
     * mirrors the gateway's own affinity thread, which always starts at the seed. A
     * blank/absent [seedId] or a seed not present in [reels] leaves the list untouched.
     */
    fun withSeedFirst(reels: List<ReelPresentation>, seedId: String?): List<ReelPresentation> {
        if (seedId.isNullOrBlank()) return reels
        val seedIndex = reels.indexOfFirst { it.id == seedId }
        if (seedIndex <= 0) return reels
        val seedReel = reels[seedIndex]
        return listOf(seedReel) + reels.filterIndexed { index, _ -> index != seedIndex }
    }

    private fun ApiPostMedia.toSizedPhoto(resolve: (String) -> String): SizedImage? {
        val url = fileUrl?.takeIf { it.isNotBlank() && mimeType.orEmpty().startsWith("image/") } ?: return null
        val variants = imageVariants.orEmpty().filter { it.url.isNotBlank() }.map { it.copy(url = resolve(it.url)) }
        return variants.takeIf { it.isNotEmpty() }?.let { SizedImage(resolve(url), width, it) }
    }

    private fun ApiPostMedia.toReelMedia(): FeedMedia? {
        val url = fileUrl ?: return null
        val mime = mimeType.orEmpty()
        val type = when {
            mime.startsWith("video/") -> FeedMediaType.VIDEO
            mime.startsWith("audio/") -> FeedMediaType.AUDIO
            mime.startsWith("image/") -> FeedMediaType.IMAGE
            else -> return null
        }
        return FeedMedia(id = id, type = type, url = url, thumbnailUrl = thumbnailUrl, thumbHash = thumbHash, duration = duration)
    }

}
