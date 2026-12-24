package me.meeshy.app.chat

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.wrapContentHeight
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.constrainHeight
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.component.talkie.TalkieHeaderLive
import me.meeshy.ui.component.talkie.TalkieHeaderLiveBar
import me.meeshy.ui.motion.meeshyPopIn
import me.meeshy.ui.motion.meeshyPopOut
import me.meeshy.ui.theme.MeeshySpacing

/**
 * La rangée de l'en-tête replié : [back], le sablier de la durée de vie ([lifetime], #26334), la zone libre, les [actions],
 * l'[avatar]. Rien ne pousse une action ni l'avatar hors de l'écran : quand la rangée est pleine, le sablier passe dessous,
 * du côté du retour.
 */
@Composable
internal fun ChatHeaderCollapsedRow(
    back: @Composable () -> Unit,
    lifetime: @Composable () -> Unit,
    freeZone: @Composable () -> Unit,
    actions: @Composable () -> Unit,
    avatar: @Composable () -> Unit,
    modifier: Modifier = Modifier,
) {
    Layout(contents = listOf(back, lifetime, freeZone, actions, avatar), modifier = modifier) { slots, constraints ->
        val (backSlot, lifetimeSlot, freeSlot, actionsSlot, avatarSlot) = slots
        val gap = MeeshySpacing.sm.roundToPx()
        val width = constraints.maxWidth
        fun room(taken: Int) = Constraints(maxWidth = (width - taken).coerceAtLeast(0))

        val backPlaced = backSlot.first().measure(room(0))
        val actionsPlaced = actionsSlot.first().measure(room(backPlaced.width + gap))
        val avatarPlaced = avatarSlot.first().measure(room(backPlaced.width + actionsPlaced.width + 2 * gap))
        val lifetimePlaced = lifetimeSlot.firstOrNull()?.measure(room(0))
        val plan = ChatHeaderRowPlan.of(width, gap, backPlaced.width, actionsPlaced.width, avatarPlaced.width, lifetimePlaced?.width)
        val freePlaced = freeSlot.first().measure(Constraints(minWidth = plan.freeWidth, maxWidth = plan.freeWidth))

        val below = lifetimePlaced.takeUnless { plan.lifetimeBeside }
        val line = listOfNotNull(backPlaced, lifetimePlaced.takeIf { plan.lifetimeBeside }, freePlaced, actionsPlaced, avatarPlaced)
        val lineHeight = line.maxOf { it.height }
        val underGap = MeeshySpacing.xs.roundToPx()
        layout(width, constraints.constrainHeight(lineHeight + (below?.let { underGap + it.height } ?: 0))) {
            line.fold(0) { x, item ->
                item.placeRelative(x, (lineHeight - item.height) / 2)
                x + item.width + gap
            }
            below?.placeRelative(0, lineHeight + underGap)
        }
    }
}

/** Le talkie actif prend toute la rangée (#17315) ; un sablier passé dessous ne l'épaissit pas. */
@Composable
internal fun BoxScope.ChatHeaderTalkieBar(live: TalkieHeaderLive) {
    val reduce = LocalReduceMotion.current
    AnimatedVisibility(
        visible = live.chrome.talkieSpansBar,
        modifier = Modifier.matchParentSize(),
        enter = meeshyPopIn(reduce),
        exit = meeshyPopOut(reduce),
        label = "talkieLiveBar",
    ) {
        TalkieHeaderLiveBar(
            live = live,
            modifier = Modifier
                .padding(top = MeeshySpacing.sm, start = MeeshySpacing.lg, end = MeeshySpacing.lg + MeeshySpacing.sm)
                .wrapContentHeight(Alignment.Top)
                .height(ChatHeaderMetrics.TAP_TARGET),
        )
    }
}
