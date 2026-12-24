package me.meeshy.app.feed

import me.meeshy.sdk.lang.ReaderPrism
import me.meeshy.sdk.lang.displayed
import me.meeshy.sdk.model.SocialAudioSurface
import me.meeshy.sdk.model.LanguageData
import me.meeshy.sdk.model.SocialAudioChoice
import me.meeshy.sdk.model.socialAudioChoice
import me.meeshy.sdk.model.CommentLikeState
import me.meeshy.sdk.model.CommentEffects
import me.meeshy.sdk.model.CommentPieceKind
import me.meeshy.sdk.model.CommentQuotedMedia
import me.meeshy.sdk.model.CommentVeilRules
import me.meeshy.sdk.model.quotedCitation
import me.meeshy.sdk.model.MessageEffects
import androidx.compose.runtime.Immutable
import me.meeshy.sdk.lang.LanguageResolver
import me.meeshy.sdk.model.ApiPostComment
import me.meeshy.sdk.model.ApiPostMedia
import me.meeshy.sdk.model.BubbleStickerSpec
import me.meeshy.sdk.model.carriesStickerReference
import me.meeshy.sdk.model.stickerPart
import me.meeshy.sdk.model.displayContent
import me.meeshy.sdk.model.isTranslated
import me.meeshy.sdk.translation.TranslationDisplay.ContentKind
import me.meeshy.ui.component.bubble.LanguageChip
import me.meeshy.ui.component.bubble.PostLanguageStrip

/**
 * A comment projected for rendering: author, Prisme-resolved content, the language
 * explorer strip, reply awareness, and the optimistic-pending flag. Pure data — built
 * by [CommentProjection] so the resolution stays unit-testable and the Compose layer
 * stays dumb.
 */
/**
 * Un média d'un commentaire : sa vignette (absente pour une vidéo sans image d'aperçu), sa nature, et ce que le plein écran
 * et l'export en lisent (#13915) — le fichier entier, ses dimensions et sa durée servies.
 */
@Immutable
data class CommentMediaPreview(
    val id: String,
    val thumbnailUrl: String?,
    val isVideo: Boolean,
    val url: String? = null,
    val width: Int? = null,
    val height: Int? = null,
    val durationMillis: Int? = null,
    /** Un commentaire vocal (#14265) : il s'écoute dans le fil, il ne s'ouvre pas en plein écran. */
    val isAudio: Boolean = false,
    /** Ce qu'est la pièce (#14386) : un FICHIER se lit par son nom et sa taille, il ne se peint pas en vignette. */
    val kind: CommentPieceKind = if (isVideo) CommentPieceKind.VIDEO else if (isAudio) CommentPieceKind.AUDIO else CommentPieceKind.IMAGE,
    val fileName: String? = null,
    val fileSize: Int? = null,
    /** Les drapeaux d'un vocal (#16541) : l'origine et les langues du lecteur qu'une piste parle, l'active étant celle jouée. */
    val audioChips: List<LanguageChip> = emptyList(),
) {
    val isFile: Boolean get() = kind == CommentPieceKind.FILE
}

@Immutable
data class CommentPresentation(
    val id: String,
    val authorName: String?,
    val authorAvatarUrl: String?,
    val createdAtIso: String?,
    val content: String,
    val isTranslated: Boolean,
    val languageStrip: List<LanguageChip>,
    val likeCount: Int,
    val isLiked: Boolean,
    val replyCount: Int,
    val parentId: String?,
    val isReply: Boolean,
    val isPending: Boolean,
    val isOwn: Boolean,
    val depth: Int = 0,
    /** Les médias joints au commentaire (#12972), dans leur ordre. */
    val media: List<CommentMediaPreview> = emptyList(),
    /** Le compte de l'auteur : sa présence servie se lit sur la carte unique. */
    val authorId: String? = null,
    /** Le flou et les effets permanents du commentaire (#14385), restreints à ce qu'un commentaire porte. */
    val effects: MessageEffects = MessageEffects(),
    /** Le lieu joint au commentaire (#14387), rendu en carte touchable sous son corps. */
    val place: FeedLocationPresentation? = null,
    /** Le média du post que le commentaire cite (#6578) : le bandeau de sa ligne ; sa cible a pu disparaître. */
    val quotedMedia: CommentQuotedMedia? = null,
    /** Les drapeaux BRUTS servis : la protection (éphémère, vue unique) n'est pas dans [effects], restreint aux bits d'un commentaire. */
    val effectFlags: Int? = null,
    /** Le sticker du commentaire (#23512), dessiné par la loi des bulles ; son PNG de repli n'est pas dans [media]. */
    val sticker: BubbleStickerSpec? = null,
    /** Le sticker voyage par sa référence : le menu n'offre pas « Modifier » (`STICKER_CONTENT_NOT_EDITABLE`). */
    val carriesStickerReference: Boolean = false,
) {
    /** Un commentaire flouté se lit sous un voile, en le touchant (iOS `CommentVeilRules`). */
    val isBlurred: Boolean get() = CommentVeilRules.isVeiled(effects, isRevealed = false)

    /** Un commentaire sans texte (un vocal, une photo seule) ne rend aucun corps : pas de ligne vide sous l'auteur (#14289). */
    val hasBody: Boolean get() = content.isNotBlank()

    /**
     * Libellé TalkBack d'une ligne — iso `ReplyCell.accessibilityLabel` : « <nom>, réponse. <contenu>.
     * <heure> ». [format] est le gabarit localisé à trois arguments positionnels ; [unknownAuthor]
     * remplace un nom absent.
     */
    fun accessibilityLabel(format: String, time: String, unknownAuthor: String): String =
        String.format(format, authorName ?: unknownAuthor, content, time)
}

object CommentProjection {

    /**
     * Project [comment] for rendering. Content follows the Prisme Linguistique exactly
     * as a feed post does ([ApiPostComment.displayContent]); [isPending] flags an
     * optimistic row awaiting server confirmation.
     *
     * @param activeLanguageCode the language the viewer switched this comment to via a
     *   flag tap (null → the default Prisme resolution). When it names a language the
     *   comment carries — a translation or the original — the displayed content and the
     *   strip's active chip both follow it; an unknown/content-less override is ignored
     *   and the default resolution stands. Mirror of [FeedPostBuilder.build], keyed per
     *   comment rather than per post.
     * @param currentUserId the signed-in viewer's id, used to derive [CommentPresentation.isOwn]
     *   (author id match) — gates the delete affordance to the viewer's own comments, mirror of
     *   iOS `FeedCommentsSheet.deleteHandler`'s `c.authorId == me` check.
     */
    fun build(
        comment: ApiPostComment,
        preferences: LanguageResolver.ContentLanguagePreferences,
        mediaBaseUrl: String?,
        isPending: Boolean = false,
        likeState: CommentLikeState = CommentLikeState(),
        activeLanguageCode: String? = null,
        currentUserId: String? = null,
        depth: Int = 0,
    ): CommentPresentation {
        val originalCode = comment.originalLanguage.normalizedCode()
        val isTranslated = comment.isTranslated(preferences)
        val activeCode = resolveActiveCode(comment, preferences, activeLanguageCode)
        val activeIsOriginal = activeCode == null || activeCode == originalCode
        val sticker = comment.stickerPart { resolveFeedMediaUrl(it, mediaBaseUrl) }
        return CommentPresentation(
            id = comment.id,
            authorId = comment.author?.id?.takeIf { it.isNotBlank() },
            authorName = (comment.author?.displayName ?: comment.author?.username)
                ?.takeIf { it.isNotBlank() },
            authorAvatarUrl = comment.author?.avatar
                ?.takeIf { it.isNotBlank() }
                ?.let { resolveFeedMediaUrl(it, mediaBaseUrl) },
            createdAtIso = comment.createdAt,
            content = resolveContent(comment, preferences, activeCode, activeIsOriginal),
            isTranslated = isTranslated,
            languageStrip = PostLanguageStrip.build(
                originalLanguage = comment.originalLanguage,
                translations = comment.translations,
                preferences = preferences,
                showingOriginal = isTranslated && activeIsOriginal,
                activeCodeOverride = activeCode,
                includeTranslatable = true,
            ),
            likeCount = likeState.displayCount(comment.id, comment.likeCount ?: 0),
            isLiked = likeState.isLiked(comment.id),
            replyCount = comment.replyCount ?: 0,
            parentId = comment.parentId?.takeIf { it.isNotBlank() },
            isReply = !comment.parentId.isNullOrBlank(),
            isPending = isPending,
            isOwn = currentUserId != null && comment.author?.id == currentUserId,
            depth = depth,
            media = mediaPreviews(comment, mediaBaseUrl, ReaderPrism.displayed(preferences, ContentKind.VOICE), audioOverride = activeLanguageCode)
                .filterNot { it.id == sticker?.pictureMediaId },
            sticker = sticker?.spec,
            carriesStickerReference = comment.carriesStickerReference,
            effects = CommentEffects.served(comment.effectFlags),
            place = FeedPostLocationBuilder.build(comment.location),
            quotedMedia = comment.quotedCitation,
            effectFlags = comment.effectFlags,
        )
    }

    private fun mediaPreviews(
        comment: ApiPostComment,
        mediaBaseUrl: String?,
        readerLanguages: List<String> = emptyList(),
        audioOverride: String? = null,
    ): List<CommentMediaPreview> =
        mediaPreviews(comment.media.orEmpty(), comment.originalLanguage, mediaBaseUrl, readerLanguages, audioOverride)

    /**
     * Les pièces d'un commentaire telles que la ligne les lit — vignette, vidéo, vocal (piste élue par le Prisme du
     * lecteur), fichier. Partagée par le fil et le calque des commentaires d'une story (#24744) : une seule lecture.
     */
    fun mediaPreviews(
        pieces: List<ApiPostMedia>,
        originalLanguage: String?,
        mediaBaseUrl: String?,
        readerLanguages: List<String> = emptyList(),
        audioOverride: String? = null,
    ): List<CommentMediaPreview> =
        pieces.sortedBy { it.order ?: 0 }.map { media ->
            // Un média servi sans type reste une image, comme avant #14386 : seul un type DÉCLARÉ fait un fichier.
            val kind = media.mimeType?.takeIf { it.isNotBlank() }?.let(CommentPieceKind::of) ?: CommentPieceKind.IMAGE
            val isVideo = kind == CommentPieceKind.VIDEO
            val isAudio = kind == CommentPieceKind.AUDIO
            val audio = if (!isAudio) null else media.socialAudioChoice(
                surface = SocialAudioSurface.COMMENT,
                carrierLanguage = originalLanguage,
                preferredLanguages = readerLanguages,
                manualOverride = audioOverride,
                resolveUrl = { resolveFeedMediaUrl(it, mediaBaseUrl) },
            )
            val still = if (!kind.isVisual) null else media.thumbnailUrl?.takeIf { it.isNotBlank() } ?: media.fileUrl?.takeIf { it.isNotBlank() && !isVideo }
            CommentMediaPreview(
                id = media.id,
                thumbnailUrl = still?.let { resolveFeedMediaUrl(it, mediaBaseUrl) },
                isVideo = isVideo,
                isAudio = isAudio,
                kind = kind,
                fileName = (media.originalName ?: media.fileName)?.takeIf { it.isNotBlank() },
                fileSize = media.fileSize,
                url = if (isAudio) {
                    audio?.url
                } else {
                    media.fileUrl?.takeIf { it.isNotBlank() }?.let { resolveFeedMediaUrl(it, mediaBaseUrl) }
                },
                width = media.width,
                height = media.height,
                durationMillis = media.duration,
                audioChips = audio?.chips().orEmpty(),
            )
        }

    /** Les drapeaux d'un vocal, dans la forme de la bande des bulles : la langue jouée est l'active. */
    private fun SocialAudioChoice.chips(): List<LanguageChip> = offered.map { code ->
        LanguageChip(code = code, info = LanguageData.info(code), isOriginal = code == originalLanguage, isActive = code == servedLanguage)
    }

    /**
     * The effective displayed language for [comment]: the viewer's [override] when it
     * names a language the comment actually carries (a translation or the original),
     * else the default Prisme resolution — the preferred translation, or the original
     * when none is preferred. Shared by [build] and the ViewModel's flag-tap handler so
     * the switch decision has one source of truth. Mirror of [FeedPostBuilder.resolveActiveCode].
     */
    fun resolveActiveCode(
        comment: ApiPostComment,
        preferences: LanguageResolver.ContentLanguagePreferences,
        override: String?,
    ): String? {
        val originalCode = comment.originalLanguage.normalizedCode()
        val preferredCode = LanguageResolver
            .preferredTranslation(comment.translations.toTranslationRows(), preferences, comment.originalLanguage, ContentKind.COMMENT)
            ?.targetLanguage?.normalizedCode()
        val requested = override.normalizedCode()?.takeIf { it.hasContentIn(comment, originalCode) }
        return requested ?: (preferredCode ?: originalCode)
    }

    private fun resolveContent(
        comment: ApiPostComment,
        preferences: LanguageResolver.ContentLanguagePreferences,
        activeCode: String?,
        activeIsOriginal: Boolean,
    ): String = when {
        activeIsOriginal -> comment.content
        else -> comment.translations
            ?.entries
            ?.firstOrNull { it.key.normalizedCode() == activeCode && it.value.text.isNotBlank() }
            ?.value?.text
            ?: comment.displayContent(preferences)
    }

    private fun String.hasContentIn(comment: ApiPostComment, originalCode: String?): Boolean =
        this == originalCode || comment.translations?.any {
            it.key.normalizedCode() == this && it.value.text.isNotBlank()
        } == true

    private fun String?.normalizedCode(): String? =
        this?.trim()?.lowercase()?.takeIf { it.isNotEmpty() }
}
