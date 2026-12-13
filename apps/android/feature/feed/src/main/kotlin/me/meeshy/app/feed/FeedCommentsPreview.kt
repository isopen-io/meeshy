package me.meeshy.app.feed

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.width
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import me.meeshy.feature.feed.R
import me.meeshy.sdk.lang.LanguageResolver
import me.meeshy.sdk.model.ApiPostComment
import me.meeshy.sdk.model.CommentEffects
import me.meeshy.sdk.model.MessageEffectFlags
import me.meeshy.sdk.model.MessageEffects
import me.meeshy.sdk.model.displayContent
import me.meeshy.ui.component.MeeshyAvatar
import me.meeshy.ui.component.comments.CommentBody
import me.meeshy.ui.component.comments.commentSwipeToReply
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme
import me.meeshy.ui.sticker.MessageStickerArtwork
import me.meeshy.sdk.model.stickerPart
import me.meeshy.sdk.model.BubbleStickerSpec

/** Un commentaire montré sous une carte du fil : son auteur et son texte servi par le Prisme. */
@Immutable
data class FeedCommentPreviewRow(
    val id: String,
    val authorName: String,
    val authorAvatarUrl: String?,
    val text: String,
    val authorId: String? = null,
    val likeCount: Int = 0,
    val effects: MessageEffects = MessageEffects(),
    /** Le sticker du commentaire (#23512, iOS `CommentStickerSlot`) : un commentaire-sticker sans texte se montre par lui. */
    val sticker: BubbleStickerSpec? = null,
)

/**
 * **Les premiers commentaires sous une carte du fil** (#14314, iOS `FeedPostCard+CommentsPreview`) : les trois plus
 * aimés, puis « Voir les N commentaires » précédé des visages des commentateurs suivants. [total] est le compte du
 * post, jamais seulement ce que la passerelle a servi.
 */
@Immutable
data class FeedCommentsPreviewState(
    val top: List<FeedCommentPreviewRow>,
    val nextCommenters: List<FeedCommentPreviewRow>,
    val total: Int,
)

object FeedCommentsPreviewBuilder {
    private const val SHOWN = 3

    /**
     * Les commentaires de premier niveau servis avec le post, rangés par cœurs. Un commentaire flouté, éphémère ou à
     * vue unique ne s'affiche pas en clair sur la carte (la feuille, elle, porte son voile) ; un commentaire sans texte
     * (média seul) cède sa place, sauf un sticker, qui se dessine (#23512). `null` : rien à montrer, la carte ne dessine rien.
     */
    fun build(
        comments: List<ApiPostComment>?,
        commentCount: Int,
        preferences: LanguageResolver.ContentLanguagePreferences,
        mediaBaseUrl: String?,
    ): FeedCommentsPreviewState? {
        val readable = comments.orEmpty()
            .filter { it.parentId.isNullOrBlank() && ((it.effectFlags ?: 0).toLong() and MessageEffectFlags.LIFECYCLE_MASK) == 0L }
            .mapNotNull { row(it, preferences, mediaBaseUrl) }
        if (readable.isEmpty()) return null
        val ranked = readable.sortedByDescending { it.second }.map { it.first }
        return FeedCommentsPreviewState(
            top = ranked.take(SHOWN),
            nextCommenters = ranked.drop(SHOWN).take(SHOWN),
            total = maxOf(commentCount, comments.orEmpty().count { it.parentId.isNullOrBlank() }),
        )
    }

    private fun row(
        comment: ApiPostComment,
        preferences: LanguageResolver.ContentLanguagePreferences,
        mediaBaseUrl: String?,
    ): Pair<FeedCommentPreviewRow, Int>? {
        val text = comment.displayContent(preferences).trim()
        val sticker = comment.stickerPart { resolveFeedMediaUrl(it, mediaBaseUrl) }?.spec
        if (text.isEmpty() && sticker == null) return null
        val author = comment.author
        return FeedCommentPreviewRow(
            id = comment.id,
            authorName = (author?.displayName ?: author?.username)?.takeIf { it.isNotBlank() }.orEmpty(),
            authorAvatarUrl = author?.avatar?.let { resolveFeedMediaUrl(it, mediaBaseUrl) },
            text = text,
            authorId = author?.id,
            likeCount = comment.likeCount ?: 0,
            effects = CommentEffects.served(comment.effectFlags),
            sticker = sticker,
        ) to (comment.likeCount ?: 0)
    }
}

/**
 * L'aperçu sous la carte : un toucher ouvre le fil des commentaires du post ; glisser une ligne vers la droite ouvre la
 * feuille déjà en réponse à ce commentaire ([onReplyTo], iOS `commentSwipeToReply` → `openComments(replyingTo:)`).
 */
@Composable
internal fun FeedCommentsPreview(
    preview: FeedCommentsPreviewState,
    onOpen: () -> Unit,
    modifier: Modifier = Modifier,
    onReplyTo: (String) -> Unit = {},
    onOpenProfile: ((String) -> Unit)? = null,
) {
    val label = pluralStringResource(R.plurals.feed_view_comments, preview.total, preview.total)
    Column(
        modifier
            .fillMaxWidth()
            .clickable(role = Role.Button, onClick = onOpen)
            .semantics(mergeDescendants = true) { contentDescription = label },
    ) {
        Spacer(Modifier.height(MeeshySpacing.sm))
        HorizontalDivider(color = MeeshyTheme.tokens.textSecondary.copy(alpha = 0.18f))
        Column(
            verticalArrangement = Arrangement.spacedBy(MeeshySpacing.md),
            modifier = Modifier.padding(top = MeeshySpacing.md),
        ) {
            preview.top.forEach { CommentPreviewRow(it, onReplyTo = onReplyTo, onOpenProfile = onOpenProfile) }
            SeeAllRow(preview, label)
        }
    }
}

@Composable
private fun CommentPreviewRow(row: FeedCommentPreviewRow, onReplyTo: (String) -> Unit, onOpenProfile: ((String) -> Unit)?) {
    Row(
        horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.sm),
        verticalAlignment = Alignment.Top,
        modifier = Modifier.fillMaxWidth().commentSwipeToReply { onReplyTo(row.id) },
    ) {
        val authorId = row.authorId
        MeeshyAvatar(
            name = row.authorName,
            size = 28.dp,
            imageUrl = row.authorAvatarUrl,
            modifier = if (authorId != null && onOpenProfile != null) Modifier.clickable { onOpenProfile(authorId) } else Modifier,
        )
        Column(Modifier.weight(1f)) {
            if (row.authorName.isNotEmpty()) {
                Text(
                    row.authorName,
                    style = MaterialTheme.typography.labelLarge,
                    fontWeight = FontWeight.SemiBold,
                    color = MeeshyTheme.tokens.textPrimary,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
            CommentBody(commentId = row.id, effects = row.effects, isBlurred = false) {
                row.sticker?.let { MessageStickerArtwork(it, animates = false, side = PREVIEW_STICKER_SIDE) }
                if (row.text.isNotEmpty()) {
                    Text(
                        row.text,
                        style = MaterialTheme.typography.bodyMedium,
                        color = MeeshyTheme.tokens.textPrimary,
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
            }
            if (row.likeCount > 0) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.xs)) {
                    Icon(MeeshyIcons.HeartFilled, contentDescription = null, tint = MeeshyPalette.Error, modifier = Modifier.size(12.dp))
                    Text(row.likeCount.toString(), style = MaterialTheme.typography.labelSmall, color = MeeshyTheme.tokens.textSecondary)
                }
            }
        }
    }
}

@Composable
private fun SeeAllRow(preview: FeedCommentsPreviewState, label: String) {
    Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.fillMaxWidth()) {
        if (preview.nextCommenters.isNotEmpty()) {
            Row(Modifier.width((20 + 14 * (preview.nextCommenters.size - 1)).dp)) {
                preview.nextCommenters.forEachIndexed { index, row ->
                    MeeshyAvatar(
                        name = row.authorName,
                        size = 20.dp,
                        imageUrl = row.authorAvatarUrl,
                        modifier = Modifier.offset(x = (-6 * index).dp),
                    )
                }
            }
            Spacer(Modifier.width(MeeshySpacing.sm))
        }
        Text(
            label,
            style = MaterialTheme.typography.labelLarge,
            fontWeight = FontWeight.SemiBold,
            color = MeeshyPalette.Indigo500,
            modifier = Modifier.weight(1f),
        )
        Icon(
            MeeshyIcons.ChevronForward,
            contentDescription = null,
            tint = MeeshyTheme.tokens.textSecondary,
            modifier = Modifier.size(16.dp),
        )
    }
}

/** Le sticker d'un commentaire sous la carte du fil (#23512) : la vignette du dessin des bulles, figée. */
private val PREVIEW_STICKER_SIDE = 56.dp
