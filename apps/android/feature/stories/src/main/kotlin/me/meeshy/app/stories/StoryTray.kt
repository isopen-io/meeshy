package me.meeshy.app.stories

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.ErrorOutline
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import me.meeshy.feature.stories.R
import me.meeshy.ui.appearance.LocalAvatarRingResolver
import me.meeshy.ui.component.avatar.AvatarBadgeLayer
import me.meeshy.ui.component.skeleton.SkeletonStoryTrayRow
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme
import me.meeshy.sdk.model.story.MyStoryAvatarAction
import me.meeshy.sdk.model.story.StoryTrayActionResolver


/** Le balayage d'expiration du plateau : chaque minute, comme iOS. */
internal const val TRAY_SWEEP_INTERVAL_MILLIS: Long = 60_000L

/**
 * Horizontal story-ring carousel rendered atop the conversation list — the
 * Android port of `StoryTrayView`. UN SEUL rail, monté en tête du fil ET de la liste des
 * conversations (#13653) : « Votre story » (ajout) reste toujours là, comme le `MyStoryButton`
 * d'iOS, même sans aucune story ; l'humeur (statut) vit sur l'avatar — badge, appui, menu —
 * et non dans une barre de pastilles à part. L'humeur d'un anneau ([moodIdOf]) est annoncée à [onMoodShown] à CHAQUE
 * apparition à l'écran et à chaque nouvelle humeur, jamais à une recomposition — iOS `countsImpression` (#13662).
 */
@Composable
fun StoryTray(
    onOpenStory: (String) -> Unit,
    modifier: Modifier = Modifier,
    onAddStory: () -> Unit = {},
    onManageStories: () -> Unit = {},
    onEditStory: ((String) -> Unit)? = null,
    onShowProfile: ((String) -> Unit)? = null,
    moodEmojiOf: (String) -> String? = { null },
    myMoodEmoji: String? = null,
    onAddStatus: (() -> Unit)? = null,
    onMoodTap: ((String) -> Unit)? = null,
    moodIdOf: (String) -> String? = { null },
    onMoodShown: ((String) -> Unit)? = null,
    viewModel: StoriesViewModel = hiltViewModel(),
    impressions: StoryTrayImpressionsViewModel = hiltViewModel(),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    val tray = state.tray
    val failures = state.failedPublishes
    LaunchedEffect(viewModel) {
        while (true) {
            kotlinx.coroutines.delay(TRAY_SWEEP_INTERVAL_MILLIS)
            viewModel.sweepExpired()
        }
    }
    if (tray.isEmpty && failures.isEmpty() && state.showSkeleton) {
        StoryTraySkeleton(modifier)
        return
    }

    Column(modifier = modifier) {
        if (state.loadFailed && tray.isEmpty) StoryTrayLoadFailure(onRetry = viewModel::refresh)
        if (failures.isNotEmpty()) {
            StoryFailedStrip(
                failures = failures,
                onRetry = viewModel::retryPublish,
                onDiscard = viewModel::discardPublish,
            )
        }
        StoryTrayRail(
            tray = tray,
            moodEmojiOf = moodEmojiOf,
            myMoodEmoji = myMoodEmoji,
            onOpenStory = onOpenStory,
            onAddStory = onAddStory,
            onManageStories = onManageStories,
            onEditStory = onEditStory,
            onShowProfile = onShowProfile,
            onAppeared = impressions::onRingAppeared,
            onAddStatus = onAddStatus,
            onMoodTap = onMoodTap,
            moodIdOf = moodIdOf,
            onMoodShown = onMoodShown,
            hasStoryHistory = state.hasStoryHistory,
        )
    }
}

/**
 * La rangée d'anneaux, collée au bord comme le `LazyHStack` d'iOS (`StoryTrayView`) : elle ne cède rien aux disques
 * flottants — iOS réserve la bande de stories au-dessus de leur zone de parcage (`FloatingButtonSafeZone.storyBand`),
 * il ne décale pas le rail. Au fil comme en tête de la liste des conversations, « Votre story » est à la même place (#13665).
 */
@Composable
internal fun StoryTrayRail(
    tray: StoryTrayPresentation,
    moodEmojiOf: (String) -> String?,
    onOpenStory: (String) -> Unit,
    onAddStory: () -> Unit,
    onManageStories: () -> Unit,
    onEditStory: ((String) -> Unit)? = null,
    onShowProfile: ((String) -> Unit)?,
    onAppeared: (String?) -> Unit,
    myMoodEmoji: String? = null,
    onAddStatus: (() -> Unit)? = null,
    onMoodTap: ((String) -> Unit)? = null,
    moodIdOf: (String) -> String? = { null },
    onMoodShown: ((String) -> Unit)? = null,
    hasStoryHistory: Boolean = false,
) {
    val reserve = rememberRailReserve(tray)
    LazyRow(
        modifier = Modifier.height(StoryEntryMetrics.height + reserve.top + reserve.bottom),
        horizontalArrangement = Arrangement.spacedBy(StoryEntryMetrics.itemSpacing),
        contentPadding = PaddingValues(
            start = StoryEntryMetrics.paddingHorizontal,
            end = StoryEntryMetrics.paddingHorizontal,
            top = StoryEntryMetrics.paddingVertical + reserve.top,
        ),
    ) {
        val selfRing = tray.self
        if (selfRing != null) {
            item(key = "self", contentType = RING_CONTENT_TYPE) {
                StoryRingCell(
                    ring = selfRing,
                    label = stringResource(R.string.stories_my_story),
                    cascadeIndex = 0,
                    moodEmoji = myMoodEmoji ?: moodEmojiOf(selfRing.userId),
                    showAddBadge = true,
                    onOpen = { onOpenStory(selfRing.userId) },
                    onTap = onManageStories,
                    tapDescription = stringResource(R.string.stories_tray_manage),
                    onShowProfile = onShowProfile?.let { open -> { open(selfRing.userId) } },
                    onAdd = onAddStory,
                    onManage = onManageStories,
                    onEdit = onEditStory,
                    onAppeared = onAppeared,
                    onAddStatus = onAddStatus,
                    onMoodTap = onAddStatus,
                    reserve = reserve,
                )
            }
        } else {
            item(key = "add", contentType = ADD_CONTENT_TYPE) {
                AddStoryItem(
                    moodEmoji = myMoodEmoji,
                    hasStoryHistory = hasStoryHistory,
                    onClick = onAddStory,
                    onManage = onManageStories,
                    onAddStatus = onAddStatus,
                    labelGap = StoryEntryMetrics.labelSpacing + reserve.bottom,
                )
            }
        }
        itemsIndexed(tray.others, key = { _, ring -> ring.userId }, contentType = { _, _ -> RING_CONTENT_TYPE }) { index, ring ->
            val moodEmoji = moodEmojiOf(ring.userId)
            val moodId = moodIdOf(ring.userId)
            if (onMoodShown != null && moodId != null && !moodEmoji.isNullOrEmpty()) {
                LaunchedEffect(moodId) { onMoodShown(moodId) }
            }
            StoryRingCell(
                ring = ring,
                label = ring.displayName,
                cascadeIndex = index + 1,
                moodEmoji = moodEmoji,
                showAddBadge = false,
                onOpen = { onOpenStory(ring.userId) },
                onShowProfile = onShowProfile?.let { open -> { open(ring.userId) } },
                onAppeared = onAppeared,
                onMoodTap = onMoodTap?.let { tap -> { tap(ring.userId) } },
                reserve = reserve,
            )
        }
    }
}

/** La place que demandent les contours du rail tel qu'il est servi, au repos quand personne n'en porte. */
@Composable
private fun rememberRailReserve(tray: StoryTrayPresentation): StoryEntryMetrics.DecorReserve {
    val resolver = LocalAvatarRingResolver.current
    return remember(resolver, tray) {
        StoryEntryMetrics.railReserve((listOfNotNull(tray.self) + tray.others).mapNotNull { resolver.resolve(it.style.decorRing) })
    }
}

private const val RING_CONTENT_TYPE = "ring"
private const val ADD_CONTENT_TYPE = "add"

/**
 * The "failed to post" strip shown above the tray when one or more story
 * publishes have exhausted their durable-outbox retries. Each row shows the
 * story preview with an explicit **Retry** and **Discard** — no dead end, no
 * silent loss (surpasses iOS, whose optimistic story just evaporates). Survives
 * process death because it is derived from the durable outbox.
 */
@Composable
private fun StoryFailedStrip(
    failures: List<StoryPublishFailures.Item>,
    onRetry: (String) -> Unit,
    onDiscard: (String) -> Unit,
) {
    Column(
        modifier = Modifier.padding(
            horizontal = MeeshySpacing.md,
            vertical = MeeshySpacing.xs,
        ),
        verticalArrangement = Arrangement.spacedBy(MeeshySpacing.xs),
    ) {
        failures.forEach { failure ->
            StoryFailedRow(
                failure = failure,
                onRetry = { onRetry(failure.cmid) },
                onDiscard = { onDiscard(failure.cmid) },
            )
        }
    }
}

@Composable
private fun StoryFailedRow(
    failure: StoryPublishFailures.Item,
    onRetry: () -> Unit,
    onDiscard: () -> Unit,
) {
    val errorColor = MeeshyTheme.tokens.error
    Row(
        modifier = Modifier
            .clip(MaterialTheme.shapes.medium)
            .background(errorColor.copy(alpha = 0.10f))
            .padding(horizontal = MeeshySpacing.sm, vertical = MeeshySpacing.xs),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.xs),
    ) {
        Icon(
            Icons.Filled.ErrorOutline,
            contentDescription = null,
            tint = errorColor,
            modifier = Modifier.size(18.dp),
        )
        Column(modifier = Modifier.weight(1f)) {
            Text(
                text = stringResource(R.string.stories_publish_failed_title),
                style = MaterialTheme.typography.labelMedium,
                color = errorColor,
                fontWeight = FontWeight.SemiBold,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            val secondary = failure.preview.ifBlank {
                pluralStringResource(
                    R.plurals.stories_publish_media_summary,
                    failure.mediaCount,
                    failure.mediaCount,
                )
            }
            Text(
                text = secondary,
                style = MaterialTheme.typography.bodySmall,
                color = MeeshyTheme.tokens.textSecondary,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }
        TextButton(onClick = onRetry) {
            Text(stringResource(R.string.stories_publish_retry))
        }
        val discardLabel = stringResource(R.string.stories_publish_discard)
        IconButton(
            onClick = onDiscard,
            modifier = Modifier.semantics { contentDescription = discardLabel },
        ) {
            Icon(
                Icons.Filled.Close,
                contentDescription = null,
                tint = MeeshyTheme.tokens.textSecondary,
                modifier = Modifier.size(18.dp),
            )
        }
    }
}

/**
 * Cold-start placeholder shown only when the cache is genuinely empty (no rows yet): six rings 96/88 like iOS
 * `SkeletonStoryTrayRow`. A warm start paints the real tray straight from Room, so this never flashes over cached data.
 */
@Composable
private fun StoryTraySkeleton(modifier: Modifier = Modifier) {
    SkeletonStoryTrayRow(modifier = modifier.height(StoryEntryMetrics.height))
}

@Composable
@OptIn(ExperimentalFoundationApi::class)
private fun AddStoryItem(
    moodEmoji: String?,
    hasStoryHistory: Boolean,
    onClick: () -> Unit,
    onManage: () -> Unit,
    onAddStatus: (() -> Unit)?,
    labelGap: Dp,
) {
    val addLabel = stringResource(R.string.stories_my_story)
    val tapsToManage = StoryTrayActionResolver.avatarTap(hasMyStory = false, hasAnyStory = hasStoryHistory) ==
        MyStoryAvatarAction.ManageStories
    val tapLabel = stringResource(if (tapsToManage) R.string.stories_tray_manage else R.string.story_tray_a11y_createStory)
    var menuOpen by remember { mutableStateOf(false) }
    Column(
        modifier = Modifier
            .width(StoryEntryMetrics.labelWidth)
            .combinedClickable(onClick = if (tapsToManage) onManage else onClick, onLongClick = { menuOpen = true })
            .semantics { role = Role.Button; contentDescription = tapLabel },
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        StoryRingMenu(
            expanded = menuOpen,
            onDismiss = { menuOpen = false },
            onViewStories = { menuOpen = false },
            onShowProfile = null,
            selfActions = StoryTraySelfMenu.actions(null, canChangeMood = onAddStatus != null),
            onAdd = { menuOpen = false; onClick() },
            onManage = { menuOpen = false; onManage() },
            onChangeMood = { menuOpen = false; onAddStatus?.invoke() },
        )
        Box(
            modifier = Modifier.size(StoryEntryMetrics.ring),
            contentAlignment = Alignment.Center,
        ) {
            Box(
                modifier = Modifier
                    .size(StoryEntryMetrics.ring)
                    .clip(CircleShape)
                    .background(MeeshyTheme.tokens.backgroundTertiary),
            )
            Icon(
                Icons.Filled.Add,
                contentDescription = null,
                tint = MeeshyPalette.Indigo500,
                modifier = Modifier.size(26.dp),
            )
            if (onAddStatus != null) {
                AvatarBadgeLayer(footprint = StoryEntryMetrics.avatar) { StatusBadge(moodEmoji = moodEmoji, onClick = onAddStatus) }
            }
        }
        StoryLabel(addLabel, unread = false, modifier = Modifier.padding(top = labelGap))
    }
}
