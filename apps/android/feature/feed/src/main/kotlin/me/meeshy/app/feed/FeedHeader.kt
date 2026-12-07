package me.meeshy.app.feed

import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.People
import androidx.compose.material.icons.filled.PlayCircle
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.stringResource
import kotlinx.coroutines.delay
import me.meeshy.feature.feed.R
import me.meeshy.sdk.model.game.FriendsAttention
import me.meeshy.sdk.model.story.PinnedBandReveal
import me.meeshy.ui.component.chrome.CollapsibleHeader
import me.meeshy.ui.component.chrome.CollapsibleHeaderActionButton
import me.meeshy.ui.component.chrome.CollapsibleHeaderDefaults
import me.meeshy.ui.component.chrome.FriendsAttentionAnchor
import me.meeshy.ui.component.chrome.ScrollMotionVisibility
import me.meeshy.ui.icons.MeeshyIcons

/**
 * The Feed's collapsible top bar — a gradient "Feed" title that shrinks as the
 * list scrolls, plus the Reels/Map/Friends actions ([feedHeaderActions]) which fade out
 * while actively scrolling. Owns the [listState] → [CollapsibleHeader] wiring so
 * [CollapsibleHeader] itself never needs to know about [LazyListState] — the same
 * pattern a future Chats header will replicate against its own list.
 */
@Composable
internal fun FeedHeader(
    listState: LazyListState,
    onOpenReels: () -> Unit,
    onOpenNearby: () -> Unit,
    pinnedBand: (@Composable (reveal: Float) -> Unit)? = null,
    friendsAttention: FriendsAttention = FriendsAttention.None,
    onOpenFriends: () -> Unit = {},
) {
    val density = LocalDensity.current
    val thresholdPx = remember(density) {
        with(density) { CollapsibleHeaderDefaults.CollapseThreshold.roundToPx() }
    }
    // Relayé seulement quand la valeur change : le décalage brut bouge à chaque image, le progrès non.
    val progress by remember(listState, thresholdPx) {
        derivedStateOf {
            FeedHeaderCollapseState.of(
                firstVisibleItemIndex = listState.firstVisibleItemIndex,
                firstVisibleItemScrollOffsetPx = listState.firstVisibleItemScrollOffset,
                thresholdPx = thresholdPx,
                isScrollInProgress = false,
                quietMillis = ScrollMotionVisibility.STILLNESS_THRESHOLD_MS,
            ).progress
        }
    }
    var quietMillis by remember { mutableLongStateOf(ScrollMotionVisibility.STILLNESS_THRESHOLD_MS) }
    LaunchedEffect(listState.isScrollInProgress) {
        if (listState.isScrollInProgress) {
            quietMillis = 0L
        } else {
            // Une seule écriture au bout du calme : l'en-tête ne se recompose pas à chaque image après un défilement (#21922).
            delay(ScrollMotionVisibility.STILLNESS_THRESHOLD_MS)
            quietMillis = ScrollMotionVisibility.STILLNESS_THRESHOLD_MS
        }
    }
    val actionsVisible = FeedHeaderCollapseState.of(
        firstVisibleItemIndex = 0,
        firstVisibleItemScrollOffsetPx = 0,
        thresholdPx = thresholdPx,
        isScrollInProgress = listState.isScrollInProgress,
        quietMillis = quietMillis,
    ).actionsVisible

    val pinnedOffsetDp by remember(listState, density) {
        derivedStateOf {
            PinnedBandReveal.scrollOffsetDp(
                listState.firstVisibleItemIndex,
                with(density) { listState.firstVisibleItemScrollOffset.toDp().value },
            )
        }
    }
    CollapsibleHeader(
        title = stringResource(R.string.feed_title),
        scrollProgress = progress,
        actionsVisible = actionsVisible,
        scrollOffsetDp = pinnedBand?.let { pinnedOffsetDp },
        titleAccessory = pinnedBand,
    ) {
        feedHeaderActions().forEach { action ->
            when (action) {
                FeedHeaderAction.REELS -> CollapsibleHeaderActionButton(
                    icon = Icons.Filled.PlayCircle,
                    contentDescription = stringResource(R.string.feed_header_reels),
                    onClick = onOpenReels,
                    enabled = actionsVisible,
                )
                FeedHeaderAction.MAP -> CollapsibleHeaderActionButton(
                    icon = MeeshyIcons.Location, // le pin 📍 (iOS `mappin.and.ellipse`), et non plus le plan replié
                    contentDescription = stringResource(R.string.feed_header_map),
                    onClick = onOpenNearby,
                    enabled = actionsVisible,
                )
                FeedHeaderAction.FRIENDS -> {
                    val base = if (friendsAttention.requests <= 0) {
                        stringResource(R.string.feed_header_friends)
                    } else {
                        stringResource(R.string.feed_header_friends_pending, friendsAttention.requests)
                    }
                    val label = friendsAttention.spoken(
                        base = base,
                        invited = stringResource(R.string.feed_header_friends_duo_invited),
                        playing = stringResource(R.string.feed_header_friends_duo_play),
                        streak = stringResource(R.string.feed_header_friends_streak),
                    )
                    FriendsAttentionAnchor(friendsAttention) {
                        CollapsibleHeaderActionButton(
                            icon = Icons.Filled.People,
                            contentDescription = label,
                            onClick = onOpenFriends,
                            enabled = actionsVisible,
                        )
                    }
                }
            }
        }
    }
}
