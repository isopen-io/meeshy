package me.meeshy.app.chat

import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.clearAndSetSemantics
import me.meeshy.feature.chat.R
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.component.kit.MeeshyBadge
import me.meeshy.ui.component.kit.MeeshyBadgeContent
import me.meeshy.ui.component.kit.MeeshyBadgeSize
import me.meeshy.ui.component.kit.MeeshyBadgeSurface
import me.meeshy.ui.component.kit.MeeshyGlassButton
import me.meeshy.ui.component.kit.MeeshyGlassButtonSize
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.motion.meeshyContentTransform
import me.meeshy.ui.motion.meeshyPopIn
import me.meeshy.ui.motion.meeshyPopOut

/**
 * The highest visible row index, or `0` when nothing has laid out yet.
 * Combined with `LazyListState.firstVisibleItemIndex` (the lowest visible
 * index), this is the raw Compose-native pair [ChatScrollGeometry.bottomEdgeIndex]
 * / [ChatScrollGeometry.topEdgeIndex] translate into the chat's semantic
 * bottom/old-end edges — which raw index means which edge flips with
 * `reverseLayout`, so callers never read this directly for that purpose.
 * Thin Compose glue over [LazyListState]'s layout info; the actual edge
 * arithmetic is the pure, tested [ChatScrollGeometry].
 */
internal fun LazyListState.lastVisibleItemIndex(): Int =
    layoutInfo.visibleItemsInfo.lastOrNull()?.index ?: 0

/** La hauteur moyenne (px) des rangées visibles, base d'estimation des rangées non composées. */
private fun LazyListState.averageRowPx(): Float {
    val visible = layoutInfo.visibleItemsInfo
    if (visible.isEmpty()) return 0f
    return visible.sumOf { it.size }.toFloat() / visible.size
}

/** Distance (px) estimée au bord ancien chargé du fil [ChatListOrientation.BottomUp]. */
internal fun LazyListState.distanceToOldEdgePx(lastIndex: Int): Float {
    val info = layoutInfo
    val edge = info.visibleItemsInfo.lastOrNull() ?: return Float.MAX_VALUE
    val overshoot = (edge.offset + edge.size - info.viewportEndOffset).toFloat()
    return ChatScrollGeometry.distanceToOldEdgePx(
        edgeIndex = edge.index,
        lastIndex = lastIndex,
        edgeOvershootPx = overshoot,
        averageRowPx = averageRowPx(),
        orientation = ChatListOrientation.BottomUp,
    )
}

/** Vrai quand le fil est à moins de [ChatScrollGeometry.NEAR_BOTTOM_THRESHOLD_DP] de son bas. */
internal fun LazyListState.isNearBottomPx(thresholdPx: Float): Boolean =
    ChatScrollGeometry.isNearBottomPx(
        ChatScrollGeometry.distanceFromBottomPx(firstVisibleItemIndex, firstVisibleItemScrollOffset, averageRowPx()),
        thresholdPx,
    )

private val PillOrigin = TransformOrigin(1f, 1f)

/**
 * The scroll-to-bottom affordance: the kit's glass button, badged, that pops in when the reader has
 * scrolled away, with a live count and a compact preview of the newest unread message
 * (iOS `ConversationScrollControlsView`). Tapping either the pill or the button jumps
 * to the latest and clears the badge. Pure decisions (visibility, count, preview) live
 * in [ScrollAffordance]; this is only the render.
 */
@Composable
internal fun ScrollToBottomControl(
    affordance: ScrollAffordanceState,
    typingParticipants: List<TypingParticipant>,
    isOffline: Boolean,
    accentColor: Color,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val content = ScrollControlContent.of(affordance, typingParticipants, isOffline)
    val reduce = LocalReduceMotion.current
    androidx.compose.animation.AnimatedVisibility(
        visible = content != ScrollControlContent.Hidden,
        modifier = modifier,
        enter = meeshyPopIn(reduce),
        exit = meeshyPopOut(reduce),
    ) {
        Column(horizontalAlignment = Alignment.End) {
            AnimatedContent(
                targetState = content,
                contentKey = { it::class },
                transitionSpec = {
                    meeshyContentTransform(
                        reduce,
                        meeshyPopIn(reduce, transformOrigin = PillOrigin) togetherWith meeshyPopOut(reduce, transformOrigin = PillOrigin),
                    )
                },
                contentAlignment = Alignment.BottomEnd,
                label = "scrollPill",
            ) { shown ->
                when (shown) {
                    is ScrollControlContent.Typing ->
                        TypingPill(label = shown.label, accentColor = accentColor, onClick = onClick)
                    is ScrollControlContent.Unread ->
                        shown.preview?.let { preview ->
                            UnreadPreviewPill(preview = preview, accentColor = accentColor, onClick = onClick)
                        }
                    is ScrollControlContent.Offline -> OfflinePill(onClick = onClick)
                    else -> Unit
                }
            }
            val badgeCount = (content as? ScrollControlContent.Unread)?.count ?: 0
            MeeshyGlassButton(
                icon = MeeshyIcons.ArrowDown,
                label = stringResource(R.string.chat_scroll_to_bottom),
                value = if (badgeCount > 0) unreadBadgeLabel(badgeCount) else null,
                onClick = onClick,
                size = MeeshyGlassButtonSize.S40,
                tint = accentColor,
                badge = if (badgeCount > 0) {
                    {
                        MeeshyBadge(
                            content = MeeshyBadgeContent.Count(badgeCount),
                            surface = MeeshyBadgeSurface.Solid,
                            tint = accentColor,
                            size = MeeshyBadgeSize.S18,
                            modifier = Modifier.align(Alignment.TopEnd).clearAndSetSemantics { },
                        )
                    }
                } else {
                    null
                },
            )
        }
    }
}
