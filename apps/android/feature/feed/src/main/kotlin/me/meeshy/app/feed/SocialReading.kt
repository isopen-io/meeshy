package me.meeshy.app.feed

import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.remember
import me.meeshy.sdk.model.ApiPostComment
import me.meeshy.sdk.model.ApiPostMedia
import me.meeshy.sdk.translation.TranslatableContent
import me.meeshy.sdk.translation.TranslationRequest

/**
 * Ce qui se lit dans une autre langue d'une publication ou d'un commentaire : son texte, puis les légendes et les voix qui
 * le suivent. Sans texte, la première légende ou voix porte la marque.
 */
@Immutable
data class SocialTexts(val main: TranslatableContent, val companions: List<TranslatableContent> = emptyList()) {
    companion object {
        fun of(text: TranslatableContent, media: List<ApiPostMedia>?, mediaBaseUrl: String?): SocialTexts? {
            val companions = media.orEmpty().sortedBy { it.order ?: Int.MAX_VALUE }.flatMap { piece ->
                listOfNotNull(
                    TranslatableContent.ofCaption(piece, text.place),
                    TranslatableContent.ofVoice(piece, text.originalLanguage, text.place, text.isProtected) { resolveFeedMediaUrl(it, mediaBaseUrl) },
                )
            }
            if (text.hasText) return SocialTexts(text, companions)
            return companions.firstOrNull()?.let { SocialTexts(it, companions.drop(1)) }
        }

        fun of(comment: ApiPostComment, postId: String, mediaBaseUrl: String?): SocialTexts? =
            of(TranslatableContent.of(comment, postId), comment.media, mediaBaseUrl)
    }
}

/** Suit ces textes tant qu'ils sont à l'écran ; `null` quand il n'y a rien à lire. */
@Composable
fun rememberSocialTranslation(texts: SocialTexts?): SocialTranslationRow? =
    texts?.let { rememberSocialTranslation(it.main, it.companions) }

/** La version servie d'un texte de cette ligne, le principal compris. */
fun SocialTranslationRow.versionOf(kind: TranslationRequest.Kind, id: String): SocialVersion? {
    val target = TranslationRequest.Target(kind, id)
    return if (content.target == target) SocialVersion(view.text, view.language) else view.companions[target]
}

/** L'adresse de la première voix de cette ligne, dans la langue lue. */
fun SocialTranslationRow.voice(): String? =
    if (content.target.kind == TranslationRequest.Kind.POST_MEDIA) view.text
    else view.companions.entries.firstOrNull { it.key.kind == TranslationRequest.Kind.POST_MEDIA }?.value?.text

private fun FeedMediaItem.reading(row: SocialTranslationRow): FeedMediaItem = copy(
    caption = row.versionOf(TranslationRequest.Kind.MEDIA_CAPTION, id)?.text ?: caption,
    voice = row.versionOf(TranslationRequest.Kind.POST_MEDIA, id) ?: voice,
)

/** Cette publication dans la version lue : son texte, ses légendes, ses voix et ses scènes. */
fun FeedPostPresentation.reading(row: SocialTranslationRow?): FeedPostPresentation {
    if (row == null) return this
    val text = row.versionOf(TranslationRequest.Kind.POST, id)?.text ?: content
    val pieces = media.map { it.reading(row) }
    val captions = pieces.associate { it.id to it.caption }
    return copy(
        content = text,
        media = pieces,
        images = images.map { image -> captions[image.id]?.let { image.copy(caption = it) } ?: image },
        scenes = scenes?.let { it.copy(captions = PostSceneCaptions.of(it.items, pieces), carrierText = text.trim().takeIf(String::isNotEmpty)) },
    )
}

/** La publication citée dans la version lue : son choix à elle, jamais celui de la publication qui la porte. */
fun RepostEmbedPresentation.reading(row: SocialTranslationRow?): RepostEmbedPresentation = if (row == null) {
    this
} else {
    copy(content = row.versionOf(TranslationRequest.Kind.POST, id)?.text ?: content, media = media.map { it.reading(row) })
}

/** Ce commentaire dans la version lue : son texte et sa voix. */
fun CommentPresentation.reading(row: SocialTranslationRow?): CommentPresentation = if (row == null) {
    this
} else {
    copy(
        content = row.versionOf(TranslationRequest.Kind.COMMENT, id)?.text ?: content,
        media = media.map { piece -> row.versionOf(TranslationRequest.Kind.POST_MEDIA, piece.id)?.let { piece.copy(url = it.text) } ?: piece },
    )
}

/** Une publication à l'écran et sa marque. */
@Immutable
class SocialPostReading(val post: FeedPostPresentation, val row: SocialTranslationRow?)

@Composable
fun rememberPostReading(post: FeedPostPresentation): SocialPostReading {
    val row = rememberSocialTranslation(post.texts)
    return remember(post, row) { SocialPostReading(post.reading(row), row) }
}
