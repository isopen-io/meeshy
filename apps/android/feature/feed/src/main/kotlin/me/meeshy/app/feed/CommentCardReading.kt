package me.meeshy.app.feed

import androidx.compose.runtime.Composable
import androidx.compose.runtime.staticCompositionLocalOf
import me.meeshy.sdk.lang.LanguageResolver
import me.meeshy.sdk.lang.ReaderPrism
import me.meeshy.sdk.lang.displayed
import me.meeshy.sdk.model.ApiAuthor
import me.meeshy.sdk.model.ApiPost
import me.meeshy.sdk.model.ApiPostComment
import me.meeshy.sdk.model.ApiPostMedia
import me.meeshy.sdk.model.AudioTranscriptCue
import me.meeshy.sdk.model.MeeshyUser
import me.meeshy.sdk.model.SocialAudioSurface
import me.meeshy.sdk.model.card.PostCommentCardAuthor
import me.meeshy.sdk.model.card.PostCommentCardComment
import me.meeshy.sdk.model.card.PostCommentCardMedia
import me.meeshy.sdk.model.card.PostCommentCardMediaKind
import me.meeshy.sdk.model.card.PostCommentCardPost
import me.meeshy.sdk.model.card.PostCommentCardSource
import me.meeshy.sdk.model.card.PostCommentCardSubject
import me.meeshy.sdk.model.card.PostCommentCardViewer
import me.meeshy.sdk.model.displayContent
import me.meeshy.sdk.model.isoToEpochMillisOrNull
import me.meeshy.sdk.model.socialAudioChoice
import me.meeshy.sdk.translation.TranslationDisplay.ContentKind

/**
 * Monte l'atelier « Imagine » sur la carte d'un commentaire (#13922). Le moteur de carte vit dans le module des
 * conversations, que le fil ne connaît pas : l'application le fournit, comme le moteur d'export des scènes
 * ([LocalSceneItemExportHost]). [key] identifie le commentaire imagé.
 */
typealias CommentCardExporter = @Composable (key: String, card: PostCommentCardSubject, onDismiss: () -> Unit) -> Unit

val LocalCommentCardExporter = staticCompositionLocalOf<CommentCardExporter?> { null }

/**
 * **CE QUE LE FIL REMET À LA COMPOSITION** (#13922, jumelle de `PostCommentCardSource.reading` iOS et de
 * `postCommentCardSourceOf` web) : le texte SERVI de chaque commentaire et du post (le Prisme), celui que la rangée visée
 * AFFICHE (sa puce de langue), et les médias que la carte peut nommer. Les règles vivent dans `PostCommentCardComposition`.
 */
internal object CommentCardReading {

    /** Le support d'un commentaire : le post tel que le fil le sert ([servedText], le Prisme ou la langue choisie). */
    fun support(post: ApiPost, servedText: String, preferences: LanguageResolver.ContentLanguagePreferences): PostCommentCardPost = PostCommentCardPost(
        type = post.type,
        visibility = post.visibility,
        createdAtMillis = isoToEpochMillisOrNull(post.createdAt) ?: 0L,
        author = authorOf(post.author),
        text = servedText,
        media = mediaOf(post.media, SocialAudioSurface.FEED_POST_CARD, post.originalLanguage, preferences),
        hasStoryCanvas = post.storyEffects != null,
    )

    /**
     * La source d'« Imager » pour [target] : son texte tel que sa rangée l'affiche ([shownText]), le fil chargé autour de
     * lui ([loaded], servi par le Prisme), les commentaires encore en vol ([pending]) et qui image ([viewer]).
     */
    fun source(
        target: ApiPostComment,
        shownText: String?,
        loaded: List<ApiPostComment>,
        pending: Set<String>,
        support: PostCommentCardPost?,
        viewer: MeeshyUser?,
        preferences: LanguageResolver.ContentLanguagePreferences,
    ): PostCommentCardSource = PostCommentCardSource(
        post = support,
        target = commentOf(target, shownText ?: target.displayContent(preferences), target.id in pending, preferences),
        thread = loaded.filter { it.id != target.id }.map { commentOf(it, it.displayContent(preferences), it.id in pending, preferences) },
        viewer = PostCommentCardViewer(
            id = viewer?.id.orEmpty(),
            displayName = viewer?.displayName?.takeIf { it.isNotBlank() } ?: viewer?.username.orEmpty(),
        ),
    )

    private fun commentOf(
        comment: ApiPostComment,
        text: String,
        inFlight: Boolean,
        preferences: LanguageResolver.ContentLanguagePreferences,
    ) = PostCommentCardComment(
        id = comment.id,
        parentId = comment.parentId?.takeIf { it.isNotBlank() },
        createdAtMillis = isoToEpochMillisOrNull(comment.createdAt) ?: 0L,
        author = authorOf(comment.author),
        text = text,
        effectFlags = (comment.effectFlags ?: 0).toLong(),
        inFlight = inFlight,
        media = mediaOf(comment.media, SocialAudioSurface.COMMENT, comment.originalLanguage, preferences),
    )

    private fun authorOf(author: ApiAuthor?) = PostCommentCardAuthor(
        id = author?.id.orEmpty(),
        displayName = author?.displayName,
        username = author?.username,
    )

    /**
     * Les photos, vidéos et sons, dans leur ordre, avec leur fichier tel que la passerelle le sert (l'atelier le joint), l'image
     * d'attente d'une vidéo, leurs côtés et leur durée ; un document ou un lieu ne se nomme pas sur une carte. Un son part avec la piste
     * que le Prisme élit ET la transcription de cette piste, jamais l'une sans l'autre.
     */
    private fun mediaOf(
        media: List<ApiPostMedia>?,
        surface: SocialAudioSurface,
        carrierLanguage: String?,
        preferences: LanguageResolver.ContentLanguagePreferences,
    ): List<PostCommentCardMedia> =
        media.orEmpty().sortedBy { it.order ?: 0 }.mapNotNull { piece ->
            kindOf(piece.mimeType)?.let { kind ->
                val card = PostCommentCardMedia(
                    id = piece.id, kind = kind, url = piece.fileUrl?.takeIf { it.isNotBlank() },
                    posterUrl = piece.thumbnailUrl?.takeIf { it.isNotBlank() }, width = piece.width, height = piece.height,
                    durationSeconds = secondsOf(piece.duration),
                )
                if (kind == PostCommentCardMediaKind.AUDIO) heard(card, piece, surface, carrierLanguage, preferences) else card
            }
        }

    private fun heard(
        card: PostCommentCardMedia,
        piece: ApiPostMedia,
        surface: SocialAudioSurface,
        carrierLanguage: String?,
        preferences: LanguageResolver.ContentLanguagePreferences,
    ): PostCommentCardMedia {
        val served = piece.socialAudioChoice(surface, carrierLanguage, ReaderPrism.displayed(preferences, ContentKind.VOICE))
        val track = served?.servedLanguage?.takeIf { it != served.originalLanguage }
            ?.let { code -> piece.translations.orEmpty().entries.firstOrNull { it.key.equals(code, ignoreCase = true) }?.value }
        val segments = if (track != null) track.segments else piece.transcription?.segments
        return card.copy(
            url = served?.url,
            durationSeconds = secondsOf(track?.durationMs) ?: card.durationSeconds,
            name = (piece.originalName ?: piece.fileName)?.takeIf { it.isNotBlank() },
            transcript = if (track != null) track.transcription else piece.transcription?.let { it.text ?: it.transcribedText },
            cues = segments.orEmpty().mapIndexed { index, segment -> AudioTranscriptCue(index, segment.text, segment.startTime, segment.endTime) },
        )
    }

    private fun secondsOf(millis: Int?): Double? = millis?.takeIf { it > 0 }?.let { it / 1000.0 }

    private fun kindOf(mimeType: String?): PostCommentCardMediaKind? {
        val type = mimeType?.lowercase().orEmpty()
        return when {
            type.startsWith("image/") -> PostCommentCardMediaKind.IMAGE
            type.startsWith("video/") -> PostCommentCardMediaKind.VIDEO
            type.startsWith("audio/") -> PostCommentCardMediaKind.AUDIO
            else -> null
        }
    }
}
