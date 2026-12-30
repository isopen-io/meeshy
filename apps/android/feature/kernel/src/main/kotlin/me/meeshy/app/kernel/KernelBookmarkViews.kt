package me.meeshy.app.kernel

import androidx.annotation.StringRes
import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import java.util.Locale
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import me.meeshy.core.kernel.kept.KernelKeptCard
import me.meeshy.core.kernel.kept.KernelKeptLink
import me.meeshy.core.kernel.screen.KernelHomeChip
import me.meeshy.core.kernel.vault.KernelKeptEntry
import me.meeshy.core.kernel.vault.KernelKeptState
import me.meeshy.core.kernel.vault.KernelKeptSummary
import me.meeshy.core.kernel.vault.KernelSeparateFolder
import me.meeshy.feature.kernel.R
import me.meeshy.sdk.model.KernelLinkMark
import me.meeshy.ui.component.composer.ComposerConfirmationDialog
import me.meeshy.ui.component.kit.MeeshyMedallion
import me.meeshy.ui.component.kit.MeeshyMedallionKind
import me.meeshy.ui.component.kit.MeeshyMedallionShape
import me.meeshy.ui.component.kit.MeeshyPersonRow
import me.meeshy.ui.component.kit.MeeshyPersonRowOutfit
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshyRadius
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme

private val PICTURE = 44.dp

internal val KernelKeptLink.Target.type: String
    get() = when (this) {
        is KernelKeptLink.Post -> type
        is KernelKeptLink.Community -> KernelLinkMark.COMMUNITY
    }

@StringRes
internal fun bookmarkKind(type: String): Int = when (type.uppercase(Locale.ROOT)) {
    "STORY" -> R.string.content_kind_story
    "REEL" -> R.string.content_kind_reel
    "STATUS" -> R.string.content_kind_mood
    KernelLinkMark.COMMUNITY -> R.string.route_title_community
    else -> R.string.content_kind_post
}

private fun bookmarkIcon(type: String): ImageVector = when (type.uppercase(Locale.ROOT)) {
    "STORY" -> MeeshyIcons.Slideshow
    "REEL" -> MeeshyIcons.Movie
    "STATUS" -> MeeshyIcons.EmojiFilled
    KernelLinkMark.COMMUNITY -> MeeshyIcons.GroupsFilled
    else -> MeeshyIcons.Article
}

/** Sous le code, le lien qu'on garde (#26059) : ce qu'il désigne, sa puce, et que rien n'est copié. */
@Composable
internal fun KernelKeepLink(mark: KernelLinkMark, modifier: Modifier = Modifier) {
    val kind = stringResource(bookmarkKind(mark.type))
    val title = mark.name.ifBlank { kind }
    val detail = mark.excerpt ?: kind.takeIf { title != kind }
    val linkOnly = stringResource(R.string.kernel_bookmark_linkOnly)
    val folder = stringResource(if (mark.subject == KernelLinkMark.Subject.COMMUNITY) R.string.route_title_communities else R.string.kernel_bookmark_folder)
    val spoken = "${listOfNotNull(title, kind.takeIf { it != title }, mark.excerpt).joinToString(", ")}. $linkOnly"
    Column(modifier = modifier.fillMaxWidth().padding(horizontal = MeeshySpacing.lg).clearAndSetSemantics { contentDescription = spoken }) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.md)) {
            MeeshyMedallion(icon = bookmarkIcon(mark.type), shape = MeeshyMedallionShape.Squircle)
            Column(modifier = Modifier.weight(1f)) {
                Text(
                    text = title,
                    style = MaterialTheme.typography.bodyMedium,
                    fontWeight = FontWeight.Medium,
                    color = MeeshyTheme.tokens.textPrimary,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
                detail?.let { Detail(it) }
            }
            Detail(folder)
        }
        Detail(linkOnly, modifier = Modifier.padding(top = MeeshySpacing.sm))
    }
}

@Composable
private fun Detail(text: String, modifier: Modifier = Modifier) {
    Text(
        text = text.replace('\n', ' '),
        style = MaterialTheme.typography.bodySmall,
        color = MeeshyTheme.tokens.textSecondary,
        maxLines = 1,
        overflow = TextOverflow.Ellipsis,
        modifier = modifier,
    )
}

/** Les puces « Publications » et « Communautés » ; [onOpen] et la suppression absents dans le panneau d'ajout : on y lit seulement. */
@Composable
internal fun KernelBookmarkList(
    chip: KernelHomeChip,
    state: KernelKeptState,
    bookmarks: KernelLiveBookmarks,
    actions: KernelKeptActions,
    apart: KernelSeparateFolder? = null,
    onRead: (KernelKeptEntry) -> Unit = {},
    onOpen: ((KernelKeptLink.Target) -> Unit)?,
) {
    val isCommunities = chip == KernelHomeChip.COMMUNITIES
    var asked by remember { mutableStateOf<KernelKeptEntry?>(null) }
    KernelKeptShelfView(
        chip = chip,
        state = state,
        actions = actions,
        emptyIcon = MeeshyIcons.Link,
        empty = stringResource(if (isCommunities) R.string.kernel_bookmark_community_empty else R.string.kernel_bookmark_empty),
        failed = stringResource(R.string.kernel_bookmark_unreachable),
        apart = apart,
    ) { entries ->
        items(entries, key = { it.id }) { entry ->
            val target = (entry.summary as? KernelKeptSummary.Link)?.link?.target
            KernelKeptRow(onDelete = { asked = entry }.takeIf { onOpen != null && state.canDelete(entry) }) {
                if (target != null) {
                    KernelBookmarkCard(target, entry.createdAtEpochMs, bookmarks, onOpen?.let { open -> { open(target) } })
                } else {
                    // Gardé à part et illisible, ou d'une version plus récente : la ligne le dit.
                    KeptMessageRow(entry, bookmarks.now(), onOpen = { onRead(entry) }.takeIf { entry.summary is KernelKeptSummary.Message })
                }
            }
        }
    }
    asked?.let { entry ->
        ComposerConfirmationDialog(
            title = stringResource(
                when {
                    entry.summary !is KernelKeptSummary.Link -> R.string.kernel_kept_delete_question
                    isCommunities -> R.string.kernel_bookmark_community_delete_question
                    else -> R.string.kernel_bookmark_delete_question
                },
            ),
            destructiveLabel = stringResource(R.string.kernel_takeOut),
            onDestructive = {
                asked = null
                actions.delete(entry)
            },
            safeLabel = stringResource(R.string.kernel_selection_cancel),
            onSafe = { asked = null },
            onDismissRequest = { asked = null },
        )
    }
}

/** Ce que la ligne dit, tiré de la seule réponse du serveur. */
internal data class KernelBookmarkLine(val title: KernelBookmarkText, val below: List<KernelBookmarkText>, val isMuted: Boolean, val press: Press) {
    enum class Press { NONE, OPEN, RETRY }

    companion object {
        fun of(card: KernelKeptCard, content: KernelBookmarkContent?, type: String, opens: Boolean): KernelBookmarkLine {
            val kind = KernelBookmarkText.Of(bookmarkKind(type))
            val retry = listOf(KernelBookmarkText.Of(R.string.kernel_retry))
            return when (card) {
                KernelKeptCard.SHOWN -> KernelBookmarkLine(
                    title = content?.title?.takeIf { it.isNotBlank() }?.let(KernelBookmarkText::Served) ?: kind,
                    below = listOfNotNull(kind, content?.text?.let(KernelBookmarkText::Served)),
                    isMuted = false,
                    press = Press.OPEN,
                )
                KernelKeptCard.OPENS_ELSEWHERE ->
                    KernelBookmarkLine(kind, listOfNotNull(KernelBookmarkText.Of(R.string.kernel_bookmark_open).takeIf { opens }), isMuted = false, press = Press.OPEN)
                KernelKeptCard.DELETED -> KernelBookmarkLine(KernelBookmarkText.Of(R.string.kernel_bookmark_deleted), emptyList(), isMuted = true, press = Press.NONE)
                KernelKeptCard.UNAVAILABLE -> KernelBookmarkLine(KernelBookmarkText.Of(unavailable(type)), retry, isMuted = true, press = Press.RETRY)
                KernelKeptCard.UNREACHABLE -> KernelBookmarkLine(KernelBookmarkText.Of(R.string.kernel_bookmark_unreachable), retry, isMuted = true, press = Press.RETRY)
                KernelKeptCard.SIGNED_OUT -> KernelBookmarkLine(KernelBookmarkText.Of(R.string.kernel_bookmark_signedOut), emptyList(), isMuted = true, press = Press.NONE)
            }
        }

        @StringRes
        private fun unavailable(type: String): Int =
            if (type == KernelLinkMark.COMMUNITY) R.string.kernel_bookmark_community_unavailable else R.string.kernel_bookmark_unavailable
    }
}

internal sealed interface KernelBookmarkText {
    data class Served(val text: String) : KernelBookmarkText

    data class Of(@StringRes val id: Int) : KernelBookmarkText
}

@Composable
private fun KernelBookmarkText.read(): String = when (this) {
    is KernelBookmarkText.Served -> text.replace('\n', ' ')
    is KernelBookmarkText.Of -> stringResource(id)
}

/** Une publication ou une communauté gardée, sous les droits du lecteur. Une panne n'est jamais dite « supprimée », et rien ne retire un lien de lui-même. */
@Composable
internal fun KernelBookmarkCard(target: KernelKeptLink.Target, keptAtEpochMs: Long?, bookmarks: KernelLiveBookmarks, onOpen: (() -> Unit)?) {
    val readings by bookmarks.readings.collectAsStateWithLifecycle()
    val reading = readings[target.id]
    var now by remember { mutableLongStateOf(bookmarks.now()) }
    LaunchedEffect(target.id) { bookmarks.read(target) }
    LaunchedEffect(reading) {
        now = bookmarks.now()
        val left = (reading?.expiresAtMs ?: return@LaunchedEffect) - now
        if (left <= 0) return@LaunchedEffect
        delay(left)
        now = bookmarks.now()
    }
    if (reading == null) {
        val kind = stringResource(bookmarkKind(target.type))
        return KernelKeptRowSkeleton(Modifier.semantics(mergeDescendants = true) { contentDescription = kind })
    }
    BookmarkRow(target, keptAtEpochMs, reading, bookmarks, now, onOpen)
}

@Composable
private fun BookmarkRow(target: KernelKeptLink.Target, keptAtEpochMs: Long?, reading: KernelBookmarkReading, bookmarks: KernelLiveBookmarks, now: Long, onOpen: (() -> Unit)?) {
    val scope = rememberCoroutineScope()
    val images by bookmarks.images.collectAsStateWithLifecycle()
    val content = reading.shown(now)
    val line = KernelBookmarkLine.of(reading.card(now), content, target.type, opens = onOpen != null)
    val title = line.title.read()
    val said = line.below.map { it.read() }
    val day = keptAtEpochMs?.let { keptDay(it, now) }
    val press: (() -> Unit)? = when (line.press) {
        KernelBookmarkLine.Press.NONE -> null
        KernelBookmarkLine.Press.OPEN -> onOpen
        KernelBookmarkLine.Press.RETRY -> { { scope.launch { bookmarks.retry(target) } } }
    }
    MeeshyPersonRow(
        title = title,
        subtitle = (listOfNotNull(day) + said).joinToString(" · ").ifEmpty { null },
        outfit = if (line.isMuted && press == null) MeeshyPersonRowOutfit.Muted else MeeshyPersonRowOutfit.Normal,
        label = (listOf(title) + said + listOfNotNull(day)).joinToString(", "),
        onPress = press,
        avatar = {
            val image = images[target.id].takeIf { content != null }
            if (image != null) {
                Image(
                    bitmap = image.asImageBitmap(),
                    contentDescription = null,
                    contentScale = ContentScale.Crop,
                    modifier = Modifier.size(PICTURE).clip(RoundedCornerShape(MeeshyRadius.sm)),
                )
            } else {
                MeeshyMedallion(
                    icon = if (line.isMuted) MeeshyIcons.Link else bookmarkIcon(target.type),
                    kind = if (line.isMuted) MeeshyMedallionKind.Neutral else MeeshyMedallionKind.Accent,
                    shape = MeeshyMedallionShape.Squircle,
                )
            }
        },
    )
}
