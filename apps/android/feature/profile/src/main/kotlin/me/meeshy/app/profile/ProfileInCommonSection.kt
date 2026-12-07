package me.meeshy.app.profile

import android.content.res.Resources
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import coil.compose.AsyncImage
import me.meeshy.feature.profile.R
import me.meeshy.sdk.model.profile.InCommonCommunity
import me.meeshy.sdk.model.profile.InCommonDigest
import me.meeshy.sdk.model.profile.InCommonFriend
import me.meeshy.sdk.model.profile.InCommonMedia
import me.meeshy.sdk.model.profile.InCommonMediaKind
import me.meeshy.sdk.util.resolveServedImageUrl
import me.meeshy.ui.component.LocalMediaBaseUrl
import me.meeshy.ui.component.MeeshyAvatar
import me.meeshy.ui.component.circles.levelTitle
import me.meeshy.ui.component.kit.MeeshyChip
import me.meeshy.ui.component.kit.MeeshyChipRow
import me.meeshy.ui.component.kit.MeeshyChipRowLayout
import me.meeshy.ui.component.kit.MeeshyChipRowSurface
import me.meeshy.ui.component.kit.MeeshySectionHeader
import me.meeshy.ui.component.kit.MeeshySectionHeaderSize
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshyRadius
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme
import me.meeshy.ui.theme.hexColor

internal const val PROFILE_IN_COMMON_TAG = "profile-in-common"
internal const val PROFILE_IN_COMMON_COMMUNITIES_TAG = "profile-in-common-communities"
internal const val PROFILE_IN_COMMON_FRIENDS_TAG = "profile-in-common-friends"
internal const val PROFILE_IN_COMMON_MEDIA_TAG = "profile-in-common-media"
internal const val PROFILE_IN_COMMON_MEDIA_TILE_TAG_PREFIX = "profile-in-common-media-"

private const val SHOWN_FRIEND_ROWS = 3
private const val MEDIA_COLUMNS = 3
private const val SHOWN_MEDIA = 9
private val COMMUNITY_CARD_WIDTH = 132.dp

/** L'en-tête d'« En commun » : le titre et le résumé « 6 conversations · 3 communautés · 12 amis » (rien sans chiffre). */
@Composable
internal fun ProfileInCommonHeader(digest: InCommonDigest, modifier: Modifier = Modifier) {
    val resources = LocalContext.current.resources
    val summary = digest.figures.joinToString(" · ") { resources.figureText(it) }
    Column(modifier.fillMaxWidth().testTag(PROFILE_IN_COMMON_TAG), verticalArrangement = Arrangement.spacedBy(MeeshySpacing.xs)) {
        MeeshySectionHeader(title = stringResource(R.string.profile_incommon_title), size = MeeshySectionHeaderSize.Sheet)
        if (summary.isNotEmpty()) {
            Text(summary, style = MaterialTheme.typography.bodyMedium, color = MeeshyTheme.tokens.textSecondary)
        }
    }
}

/** Les parties servies, dans l'ordre de la planche : communautés, amis, médias. Une partie fermée ou vide ne se dessine pas. */
@Composable
internal fun ProfileInCommonParts(
    digest: InCommonDigest,
    shownFilter: InCommonMediaKind?,
    shownMedia: List<InCommonMedia>,
    accentHex: String,
    onSelectFilter: (InCommonMediaKind) -> Unit,
    onOpenImage: (String) -> Unit,
    onOpenConversation: (String) -> Unit,
    modifier: Modifier = Modifier,
) {
    Column(modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(MeeshySpacing.xl)) {
        if (digest.communities.isNotEmpty()) ProfileInCommonCommunities(digest.communities, accentHex)
        if (digest.friends.isNotEmpty()) ProfileInCommonFriends(digest, accentHex)
        if (shownFilter != null) {
            ProfileInCommonMedia(digest, shownFilter, shownMedia, onSelectFilter, onOpenImage, onOpenConversation)
        }
    }
}

@Composable
private fun ProfileInCommonCommunities(communities: List<InCommonCommunity>, accentHex: String) {
    val resources = LocalContext.current.resources
    Column(Modifier.fillMaxWidth().testTag(PROFILE_IN_COMMON_COMMUNITIES_TAG), verticalArrangement = Arrangement.spacedBy(MeeshySpacing.md)) {
        MeeshySectionHeader(
            title = stringResource(R.string.profile_incommon_communities),
            size = MeeshySectionHeaderSize.Column,
            count = communities.size,
        )
        Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.md)) {
            communities.forEach { community ->
                val members = community.memberCount?.let { resources.getQuantityString(R.plurals.profile_incommon_members, it, it) }
                Column(
                    modifier = Modifier
                        .width(COMMUNITY_CARD_WIDTH)
                        .clip(RoundedCornerShape(MeeshyRadius.md))
                        .background(MeeshyTheme.tokens.backgroundSecondary)
                        .padding(MeeshySpacing.md)
                        .semantics(mergeDescendants = true) {},
                    verticalArrangement = Arrangement.spacedBy(MeeshySpacing.sm),
                ) {
                    MeeshyAvatar(
                        name = community.name,
                        size = 44.dp,
                        containerColor = hexColor(accentHex, MeeshyPalette.Indigo500),
                        imageUrl = community.avatar,
                    )
                    Text(
                        community.name,
                        style = MaterialTheme.typography.labelLarge,
                        fontWeight = FontWeight.SemiBold,
                        color = MeeshyTheme.tokens.textPrimary,
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis,
                    )
                    members?.let { Text(it, style = MaterialTheme.typography.labelSmall, color = MeeshyTheme.tokens.textSecondary) }
                }
            }
        }
    }
}

@Composable
private fun ProfileInCommonFriends(digest: InCommonDigest, accentHex: String) {
    val resources = LocalContext.current.resources
    val lead = digest.friendLead
    Column(Modifier.fillMaxWidth().testTag(PROFILE_IN_COMMON_FRIENDS_TAG), verticalArrangement = Arrangement.spacedBy(MeeshySpacing.sm)) {
        MeeshySectionHeader(
            title = stringResource(R.string.profile_incommon_friends),
            size = MeeshySectionHeaderSize.Column,
            count = digest.friendsTotal,
        )
        Text(
            resources.friendLeadText(lead.names, lead.others),
            style = MaterialTheme.typography.bodyMedium,
            color = MeeshyTheme.tokens.textSecondary,
        )
        digest.friends.take(SHOWN_FRIEND_ROWS).forEach { friend -> ProfileInCommonFriendRow(friend, accentHex) }
    }
}

@Composable
private fun ProfileInCommonFriendRow(friend: InCommonFriend, accentHex: String) {
    val circle = friend.circle?.let { levelTitle(it, config = null) }
    val said = circle?.let { stringResource(R.string.profile_incommon_friend_circle, friend.shownName, it) } ?: friend.shownName
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .heightIn(min = 48.dp)
            .semantics(mergeDescendants = true) { contentDescription = said },
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.md),
    ) {
        MeeshyAvatar(
            name = friend.shownName,
            size = 40.dp,
            containerColor = hexColor(accentHex, MeeshyPalette.Indigo500),
            imageUrl = friend.avatar,
        )
        Column(Modifier.weight(1f)) {
            Text(
                friend.shownName,
                style = MaterialTheme.typography.labelLarge,
                fontWeight = FontWeight.Medium,
                color = MeeshyTheme.tokens.textPrimary,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            Text("@${friend.username}", style = MaterialTheme.typography.labelSmall, color = MeeshyTheme.tokens.textSecondary, maxLines = 1)
        }
        circle?.let { Text(it, style = MaterialTheme.typography.labelSmall, color = MeeshyTheme.tokens.textMuted) }
    }
}

@Composable
private fun ProfileInCommonMedia(
    digest: InCommonDigest,
    kind: InCommonMediaKind,
    shown: List<InCommonMedia>,
    onSelectFilter: (InCommonMediaKind) -> Unit,
    onOpenImage: (String) -> Unit,
    onOpenConversation: (String) -> Unit,
) {
    val chips = digest.mediaFilters.map { MeeshyChip(id = it, title = stringResource(it.titleRes()), icon = it.glyph()) }
    val items = remember(shown) { shown.take(SHOWN_MEDIA) }
    Column(Modifier.fillMaxWidth().testTag(PROFILE_IN_COMMON_MEDIA_TAG), verticalArrangement = Arrangement.spacedBy(MeeshySpacing.md)) {
        MeeshySectionHeader(
            title = stringResource(R.string.profile_incommon_media),
            size = MeeshySectionHeaderSize.Column,
            count = digest.mediaTotal,
        )
        MeeshyChipRow(
            chips = chips,
            selection = setOf(kind),
            label = stringResource(R.string.profile_incommon_media_filters),
            onChange = { _, tapped -> onSelectFilter(tapped) },
            layout = MeeshyChipRowLayout.Scroll,
            surface = MeeshyChipRowSurface.Theme,
        )
        items.chunked(MEDIA_COLUMNS).forEach { rowItems ->
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.xs)) {
                rowItems.forEach { media ->
                    ProfileInCommonMediaTile(media, Modifier.weight(1f), onOpenImage, onOpenConversation)
                }
                repeat(MEDIA_COLUMNS - rowItems.size) { Box(Modifier.weight(1f)) }
            }
        }
    }
}

@Composable
private fun ProfileInCommonMediaTile(
    media: InCommonMedia,
    modifier: Modifier,
    onOpenImage: (String) -> Unit,
    onOpenConversation: (String) -> Unit,
) {
    val base = LocalMediaBaseUrl.current
    val thumbnail = resolveServedImageUrl(media.thumbnailUrl ?: media.fileUrl.takeIf { media.kind == InCommonMediaKind.IMAGE }, base)
    val full = resolveServedImageUrl(media.fileUrl, base)
    val name = media.originalName?.takeIf { it.isNotBlank() } ?: stringResource(media.kind.titleRes())
    val conversationId = media.conversationId
    val action: (() -> Unit)? = when {
        media.kind == InCommonMediaKind.IMAGE && full != null -> ({ onOpenImage(full) })
        conversationId != null -> ({ onOpenConversation(conversationId) })
        else -> null
    }
    Box(
        modifier = modifier
            .aspectRatio(1f)
            .clip(RoundedCornerShape(MeeshyRadius.xs))
            .background(MeeshyTheme.tokens.backgroundSecondary)
            .then(
                if (action != null) {
                    Modifier.clickable(role = Role.Button, onClickLabel = stringResource(R.string.profile_incommon_open_media, name), onClick = action)
                } else {
                    Modifier
                },
            )
            .semantics { contentDescription = name }
            .testTag(PROFILE_IN_COMMON_MEDIA_TILE_TAG_PREFIX + media.id),
        contentAlignment = Alignment.Center,
    ) {
        if (thumbnail != null) {
            AsyncImage(model = thumbnail, contentDescription = null, contentScale = ContentScale.Crop, modifier = Modifier.fillMaxSize())
        } else {
            Icon(media.kind.glyph(), contentDescription = null, tint = MeeshyTheme.tokens.textMuted, modifier = Modifier.size(28.dp))
        }
    }
}

private fun InCommonMediaKind.titleRes(): Int = when (this) {
    InCommonMediaKind.IMAGE -> R.string.profile_incommon_filter_image
    InCommonMediaKind.VIDEO -> R.string.profile_incommon_filter_video
    InCommonMediaKind.AUDIO -> R.string.profile_incommon_filter_audio
    InCommonMediaKind.LINK -> R.string.profile_incommon_filter_link
    InCommonMediaKind.FILE -> R.string.profile_incommon_filter_file
}

private fun InCommonMediaKind.glyph(): ImageVector = when (this) {
    InCommonMediaKind.IMAGE -> MeeshyIcons.Photo
    InCommonMediaKind.VIDEO -> MeeshyIcons.Video
    InCommonMediaKind.AUDIO -> MeeshyIcons.Mic
    InCommonMediaKind.LINK -> MeeshyIcons.Link
    InCommonMediaKind.FILE -> MeeshyIcons.AttachFile
}

internal fun Resources.figureText(figure: InCommonDigest.Figure): String = when (figure) {
    is InCommonDigest.Figure.Conversations -> getQuantityString(R.plurals.profile_incommon_summary_conversations, figure.count, figure.count)
    is InCommonDigest.Figure.Communities -> getQuantityString(R.plurals.profile_incommon_summary_communities, figure.count, figure.count)
    is InCommonDigest.Figure.Friends -> getQuantityString(R.plurals.profile_incommon_summary_friends, figure.count, figure.count)
}

/** « Mina, Kwame et 10 autres » ; « Mina et Kwame » quand il n'y a personne d'autre ; un prénom seul quand il est seul. */
internal fun Resources.friendLeadText(names: List<String>, others: Int): String = when {
    others > 0 -> getQuantityString(R.plurals.profile_incommon_friend_lead, others, names.joinToString(", "), others)
    names.size >= 2 -> getString(R.string.profile_incommon_friend_pair, names[0], names[1])
    else -> names.joinToString(", ")
}
