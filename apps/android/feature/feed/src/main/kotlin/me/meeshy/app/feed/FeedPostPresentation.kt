package me.meeshy.app.feed

import me.meeshy.sdk.lang.ReaderPrism
import androidx.compose.runtime.Immutable
import me.meeshy.sdk.lang.LanguageResolver
import me.meeshy.sdk.lang.displayed
import me.meeshy.sdk.theme.authorAccentHex
import me.meeshy.sdk.theme.storyAccentHex
import me.meeshy.sdk.model.ApiPost
import me.meeshy.sdk.model.KernelLinkMark
import me.meeshy.sdk.model.commentsClosed
import me.meeshy.sdk.model.FeedMediaType
import me.meeshy.sdk.model.MeeshyImageVariant
import me.meeshy.sdk.model.MosaicLayoutMode
import me.meeshy.sdk.model.PostMediaPresentation
import me.meeshy.sdk.model.PostType
import me.meeshy.sdk.model.SceneMotion
import me.meeshy.sdk.model.SceneShape
import me.meeshy.sdk.model.card.PostCommentCardPost
import me.meeshy.sdk.model.composesScene
import me.meeshy.sdk.model.displayContent
import me.meeshy.sdk.model.trackedLinkMap
import me.meeshy.sdk.model.resolvedLayout
import me.meeshy.sdk.model.StoryItem
import me.meeshy.sdk.story.sceneItems
import me.meeshy.sdk.story.toStoryItem
import me.meeshy.sdk.translation.TranslatableContent
import me.meeshy.sdk.translation.TranslationDisplay.ContentKind

/** An image attachment ready for display in a feed card. */
@Immutable
data class FeedPostImage(
    val id: String,
    val url: String,
    val thumbnailUrl: String?,
    val width: Int?,
    val height: Int?,
    val thumbHash: String?,
    /**
     * The media's caption, Prisme-resolved to the viewer's preferred language
     * (#6280) — `null` when the media carries no caption at all. Distinct from
     * [FeedPostPresentation.content] (`Post.content`) and from any alt text:
     * three separate contents, never confused even at equal strings.
     */
    val caption: String? = null,
    /**
     * Author-authored accessibility description (`PostMedia.alt`, #6739), served
     * verbatim (no Prisme resolution — unlike [caption], it carries no
     * translation pipeline on the wire). `null`/blank means the author wrote
     * none; consumers fall back to a generic localized label in that case.
     */
    val alt: String? = null,
    /** Les largeurs réduites servies, adresses résolues ([FeedCardImage]). */
    val variants: List<MeeshyImageVariant> = emptyList(),
)

/**
 * Les scènes d'un post composé sur la scène (#13863 R7, iOS `PostSceneCard` / `PostSceneMosaic`) : elles se peignent à la place
 * de ses médias, dans la disposition que l'auteur a choisie, sur la couleur de l'auteur. [captions] : la légende propre de chaque
 * scène, rang pour rang ([PostSceneCaptions]) ; [offersSound] : une scène a quelque chose à faire entendre, que la fiche du post
 * laisse couper (#13893) ; [frames] : ce que la carte montre de chaque scène, rang pour rang ([PostSceneFrames], #14199) ;
 * [carrierText] : le texte du post servi par le Prisme, qui légende en plein écran une scène sans légende propre (#14200) ;
 * [moving] : chaque scène bouge-t-elle, rang pour rang ; [soundCredit] : le son que la fiche nomme (#14201).
 */
@Immutable
data class FeedPostScenes(
    val items: List<StoryItem>,
    val layout: MosaicLayoutMode,
    val accentHex: String?,
    val captions: List<String?> = emptyList(),
    val offersSound: Boolean = false,
    val frames: List<SceneCardFraming> = emptyList(),
    val carrierText: String? = null,
    val moving: List<Boolean> = emptyList(),
    val soundCredit: SceneSoundCredit = SceneSoundCredit.None,
) {
    /** Le rapport du carrousel : sa page la plus HAUTE, pour n'en rogner aucune ; le gabarit 9:16 sans cadrage connu. */
    val carouselAspect: Double get() = frames.mapNotNull(SceneCardFraming::pageAspect).minOrNull() ?: SceneShape.ASPECT
}

/**
 * A feed post projected for rendering: Prisme-resolved content, the viewer's own
 * like state (never inferred from the public count) and resolved media URLs.
 *
 * Pure data — built by [FeedPostBuilder] so the resolution is unit-testable and
 * the Compose layer stays dumb.
 */
@Immutable
data class FeedPostPresentation(
    val id: String,
    val authorId: String?,
    val authorUsername: String?,
    val authorName: String?,
    val authorAvatarUrl: String?,
    val createdAtIso: String?,
    val content: String,
    val moodEmoji: String?,
    val images: List<FeedPostImage>,
    /** Tous les médias du post (image, vidéo, audio, document), plafonnés à `MAX_POST_MEDIA`. */
    val media: List<FeedMediaItem> = emptyList(),
    val likeCount: Int,
    val isLiked: Boolean,
    val bookmarkCount: Int,
    val isBookmarked: Boolean,
    val commentCount: Int,
    val repostCount: Int,
    /** Les partages du post (iOS `FeedPost.shareCount`), 0 quand la passerelle n'en sert pas. */
    val shareCount: Int = 0,
    /** L'accent de l'auteur (hex), passé en PARAMÈTRE à la barre d'actions ; `null` : teintes neutres. */
    val accentHex: String? = null,
    /** Le lecteur a republié ce post — servi par la passerelle, ou posé au geste en attendant sa réponse (#14456). */
    val isReposted: Boolean = false,
    val isPinned: Boolean,
    val isEdited: Boolean,
    val isReel: Boolean,
    val repostEmbed: RepostEmbedPresentation?,
    val viewCount: Int,
    val impressionCount: Int,
    /** Points que ce post a rapportés au lecteur (#9569) ; `null` : non servi. La marque « · ✦+N » les montre. */
    val viewerPoints: Int? = null,
    /** Personnes distinctes ayant ouvert le post (`uniqueViewCount`) — montrée à l'auteur seul. */
    val uniqueViewCount: Int? = null,
    /** True when the signed-in viewer authored this post — gates the author-only reach line. */
    val isAuthor: Boolean,
    /** The post's shared place, or null when none — mirror of iOS `post.location`. */
    val location: FeedLocationPresentation? = null,
    /** Distance in meters from the viewer — only present on the Nearby feed. */
    val distanceMeters: Double? = null,
    /** The author's layout (#6514), already resolved — the carousel when the post declares none. */
    val layout: MosaicLayoutMode = MosaicLayoutMode.FALLBACK,
    /** Ce qui s'y lit dans une autre langue ; `null` : rien à lire. */
    val texts: SocialTexts? = null,
    /** Ce que le réel montre au repos (iOS `ReelFeedCard`) ; `null` pour tout autre post. */
    val reelCover: ReelCover? = null,
    /** Rapport largeur / hauteur de la carte du réel (`ReelCoverResolver.cardAspect`). */
    val reelAspect: Float = ReelCoverResolver.cardAspect(null, null),
    /** Les scènes d'un post composé sur la scène, peintes à la place de [images] ; `null` pour tout autre post. */
    val scenes: FeedPostScenes? = null,
    /** Ce qu'« Imager » ouvre dans l'atelier de carte (#16393) : la carte du post, et le rendu de ses scènes s'il est composé ; `null` : rien ne s'image. */
    val imager: PostImagerRequest? = null,
    /** Le post tel qu'« Imager » un de ses commentaires le met en tête (#13922) : son texte servi, son audience, ses médias. */
    val commentCardSupport: PostCommentCardPost? = null,
    /** Les premiers commentaires que la carte montre sous ses actions (#14314) ; `null` : aucun à montrer. */
    val commentsPreview: FeedCommentsPreviewState? = null,
    /** `pseudo (minuscules) -> userId` des personnes que le post mentionne : seules ces @mentions se rendent cliquables. */
    val mentionUserIds: Map<String, String> = emptyMap(),
    /** `pseudo -> nom d'affichage` des personnes mentionnées (le texte montre `@Nom`). */
    val mentionDisplayNames: Map<String, String> = emptyMap(),
    /** `urlBrute -> jeton` des liens suivis : le toucher passe par la redirection de la passerelle. */
    val trackedLinks: Map<String, String> = emptyMap(),
    /** La langue d'origine du texte du post : le porteur de la langue d'un audio sans transcription (Prisme audio). */
    val originalLanguage: String? = null,
    /** Les commentaires de CE post sont fermés (#16541) : le menu offre « Réactiver ». */
    val commentsDisabled: Boolean = false,
    /** Fermés par ce post ou par celui qu'il republie : le fil se lit, le composeur cède la place au bandeau. */
    val commentsClosed: Boolean = false,
    /** Le rôle de plateforme du LECTEUR : la modération (MODERATOR, ADMIN, BIGBOSS) ferme les commentaires d'autrui. */
    val viewerRole: String? = null,
    /** Le lien que « Ajouter au Kernel » garde du post (#26059) ; `null` : pas encore envoyé, il n'a pas d'adresse. */
    val kernelMark: KernelLinkMark? = null,
    /** La coche de l'auteur, « Autoriser à garder dans le Kernel » (#22821). */
    val keeping: FeedPostKeeping? = null,
    /** L'audience servie : d'elle partent les niveaux que la modération peut donner (#26974). */
    val visibility: String? = null,
) {
    val moderated: ModeratedPublication get() = ModeratedPublication(id, visibility)

    /**
     * Le réel que ce réel republie, quand il n'a pas de média propre : la carte montre alors UNE couverture, celle du
     * réel source, signée de son auteur d'origine et ouvrant ce réel-là (iOS `ReelFeedCard.repostedReel`).
     */
    val republishedReel: RepostEmbedPresentation?
        get() = repostEmbed?.takeIf { isReel && media.isEmpty() && it.isReel && !it.isUnavailable }

    /** Le réel que la carte ouvre : le réel cité d'une republication, sinon ce réel. */
    val reelOpenId: String get() = republishedReel?.id ?: id

    /** Ce réel se montre en carte plein cadre, légende en surimpression (iOS `ReelFeedCard`). */
    val showsReelCard: Boolean get() = isReel && reelCover != null

    /** Le pseudo de l'auteur d'origine, pour l'attribution `↻ @pseudo` de l'en-tête ; `null` sans repost servi. */
    val repostAttribution: String?
        get() = repostEmbed?.takeUnless { it.isUnavailable }
            ?.let { it.authorUsername ?: it.authorName }

    /** Carrousel pour un post, diaporama horizontal pour un reel (iOS `PostMediaPresentation.default`). */
    val mediaPresentation: PostMediaPresentation
        get() = PostMediaPresentation.defaultFor(if (isReel) PostType.REEL else PostType.POST)
}

object FeedPostBuilder {

    /**
     * Project [post] for rendering.
     *
     */
    fun build(
        post: ApiPost,
        preferences: LanguageResolver.ContentLanguagePreferences,
        mediaBaseUrl: String?,
        currentUserId: String? = null,
        viewerRole: String? = null,
    ): FeedPostPresentation {
        val preferredLanguages = ReaderPrism.displayed(preferences, ContentKind.CAPTION)
        val media = FeedMediaMapper.map(post.media, preferredLanguages, mediaBaseUrl)
        val images = media
            .filter { it.type == FeedMediaType.IMAGE }
            .map { item ->
                FeedPostImage(
                    id = item.id,
                    url = item.url,
                    thumbnailUrl = item.thumbnailUrl,
                    width = item.width,
                    height = item.height,
                    thumbHash = item.thumbHash,
                    caption = item.caption,
                    alt = item.alt,
                    variants = item.variants,
                )
            }
        val isReel = post.type.equals("reel", ignoreCase = true)
        // iOS `FeedPost.reelDisplayMedia` : un réel republié sans média propre montre le réel qu'il republie.
        val reelMedia = if (isReel) media.ifEmpty { FeedMediaMapper.map(post.repostOf?.media, preferredLanguages, mediaBaseUrl) } else media
        val content = post.displayContent(preferences)
        val scenes = if (isReel) null else post.sceneItems()?.let { read ->
            val documents = PostSceneFrames.documents(post.storyEffects, read.items)
            FeedPostScenes(
                items = read.items,
                layout = read.layout,
                accentHex = post.author.storyAccentHex(),
                captions = PostSceneCaptions.of(read.items, media),
                offersSound = PostSceneSound.offers(read.items),
                frames = PostSceneFrames.of(documents),
                carrierText = content.trim().takeIf(String::isNotEmpty),
                moving = documents.map(SceneMotion::isCinematic),
                soundCredit = PostSceneSound.credit(read.items, post.storyEffects?.canvas?.sound),
            )
        }
        val mentioned = post.mentionedUsers.orEmpty().filter { it.username.isNotBlank() }.map { Triple(it.username, it.userId, it.displayName) } +
            post.mentions.orEmpty().filter { it.display.isPubliclyVisible && it.username.isNotBlank() }.map { Triple(it.username, it.userId, it.displayName) }
        val composedReel = if (isReel) post.toStoryItem().takeIf { it.storyEffects.composesScene() } else null
        val support = CommentCardReading.support(post, content, preferences)
        val repostEmbed = RepostEmbedBuilder.forPost(post, preferences, mediaBaseUrl)
        return FeedPostPresentation(
            id = post.id,
            authorId = post.author?.id,
            authorUsername = post.author?.username,
            authorName = (post.author?.displayName ?: post.author?.username)
                ?.takeIf { it.isNotBlank() },
            authorAvatarUrl = post.author?.avatar
                ?.let { resolveFeedMediaUrl(it, mediaBaseUrl) },
            createdAtIso = post.createdAt,
            content = content,
            moodEmoji = post.moodEmoji?.takeIf { it.isNotBlank() },
            images = images,
            media = media,
            likeCount = post.likeCount ?: 0,
            isLiked = post.isLikedByMe == true,
            bookmarkCount = post.bookmarkCount ?: 0,
            isBookmarked = post.isBookmarkedByMe == true,
            commentCount = post.commentCount ?: 0,
            repostCount = post.repostCount ?: 0,
            shareCount = post.shareCount ?: 0,
            accentHex = post.authorAccentHex(),
            isReposted = post.isRepostedByMe == true,
            isPinned = post.isPinned == true,
            isEdited = post.isEdited == true,
            isReel = isReel,
            repostEmbed = repostEmbed,
            viewCount = post.viewCount ?: 0,
            impressionCount = post.impressionCount ?: 0,
            viewerPoints = post.viewerPoints,
            uniqueViewCount = post.uniqueViewCount,
            isAuthor = currentUserId != null && post.author?.id == currentUserId,
            location = FeedPostLocationBuilder.build(post.location),
            distanceMeters = post.distanceMeters,
            layout = post.storyEffects.resolvedLayout,
            texts = SocialTexts.of(TranslatableContent.of(post), post.media, mediaBaseUrl),
            reelCover = if (isReel) ReelCoverResolver.resolve(reelMedia, post.authorAccentHex()) { post.toStoryItem() } else null,
            reelAspect = reelMedia.reelVisual().let { ReelCoverResolver.cardAspect(it?.width, it?.height) },
            scenes = scenes,
            imager = PostImaging.of(post.id, support, PostImaging.scenesOf(scenes, composedReel, post.authorAccentHex()), ephemeral = post.expiresAt != null),
            commentCardSupport = support,
            commentsPreview = FeedCommentsPreviewBuilder.build(post.comments, post.commentCount ?: 0, preferences, mediaBaseUrl),
            mentionUserIds = mentioned.associate { it.first.lowercase() to it.second },
            mentionDisplayNames = mentioned.mapNotNull { (u, _, n) -> n?.takeIf(String::isNotBlank)?.let { u to it } }.toMap(),
            trackedLinks = post.trackedLinkMap,
            originalLanguage = post.originalLanguage,
            commentsDisabled = post.commentsDisabled,
            commentsClosed = post.commentsClosed,
            viewerRole = viewerRole,
            keeping = FeedPostKeeping.of(post, currentUserId),
            visibility = post.visibility,
            kernelMark = KernelLinkMark.of(post, shown = content),
        )
    }
}
