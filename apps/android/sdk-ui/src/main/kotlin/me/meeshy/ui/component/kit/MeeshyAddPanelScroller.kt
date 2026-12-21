package me.meeshy.ui.component.kit

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.wrapContentWidth
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.ProgressBarRangeInfo
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.progressBarRangeInfo
import androidx.compose.ui.semantics.setProgress
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlin.math.roundToInt
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme

/**
 * **La poignée de défilement rapide (K56)**, dans la marge droite d'une liste longue : une piste fine, ses sections (les
 * années) le long d'elle, un curseur à la place du repère courant. Tirée, elle saute de repère en repère et une bulle annonce
 * celui sous le doigt ; TalkBack la règle d'un repère à la fois. Moins de deux repères : rien, la marge reste.
 *
 * Pendant iOS : `MeeshyAddPanelScroller`.
 */
@Composable
public fun MeeshyAddPanelScroller(marks: MeeshyAddPanelMarks, tint: Color, modifier: Modifier = Modifier) {
    val count = marks.marks.size
    if (!MeeshyAddPanelScrollRule.showsHandle(count)) {
        Box(modifier)
        return
    }
    var dragged by remember { mutableStateOf<Int?>(null) }
    val latestMarks by rememberUpdatedState(marks)
    val shown = MeeshyAddPanelScrollRule.shown(dragged, marks.currentIndex, count)
    val trackColor = MeeshyTheme.tokens.controlFill
    val sectionColor = MeeshyTheme.tokens.textSecondary
    val density = LocalDensity.current
    BoxWithConstraints(
        modifier = modifier.semantics(marks, shown, count),
        contentAlignment = Alignment.TopEnd,
    ) {
        val heightPx = constraints.maxHeight.toFloat()
        val thumbHeightPx = with(density) { MeeshyAddPanelScrollRule.THUMB_HEIGHT_DP.dp.toPx() }
        val fraction = shown?.let { MeeshyAddPanelScrollRule.fraction(it, count) } ?: 0f
        val thumbTop = (heightPx - thumbHeightPx).coerceAtLeast(0f) * fraction
        Canvas(
            Modifier
                .matchParentSize()
                .pointerInput(count) {
                    fun jump(y: Float) {
                        val index = MeeshyAddPanelScrollRule.index(y, size.height.toFloat(), count) ?: return
                        if (index == dragged) return
                        dragged = index
                        latestMarks.marks.getOrNull(index)?.let(latestMarks.onMark)
                    }
                    awaitEachGesture {
                        val down = awaitFirstDown()
                        down.consume()
                        jump(down.position.y)
                        do {
                            val event = awaitPointerEvent()
                            event.changes.filter { it.pressed }.forEach { change ->
                                change.consume()
                                jump(change.position.y)
                            }
                        } while (event.changes.any { it.pressed })
                        dragged = null
                    }
                },
        ) {
            val inset = TRACK_INSET_DP.dp.toPx()
            val trackWidth = MeeshyAddPanelScrollRule.TRACK_WIDTH_DP.dp.toPx()
            val thumbWidth = MeeshyAddPanelScrollRule.THUMB_WIDTH_DP.dp.toPx()
            val trackLeft = size.width - inset - trackWidth
            drawRoundRect(
                color = trackColor,
                topLeft = Offset(trackLeft, 0f),
                size = Size(trackWidth, size.height),
                cornerRadius = CornerRadius(trackWidth / 2f),
            )
            drawRoundRect(
                color = tint,
                topLeft = Offset(trackLeft - (thumbWidth - trackWidth) / 2f, thumbTop),
                size = Size(thumbWidth, thumbHeightPx),
                cornerRadius = CornerRadius(thumbWidth / 2f),
            )
        }
        val lineHeight = SECTION_LINE_DP.dp
        val lineHeightPx = with(density) { lineHeight.toPx() }
        val trackSpan = (heightPx - lineHeightPx).coerceAtLeast(0f)
        val gapPx = with(density) { MeeshyAddPanelScrollRule.SECTION_GAP_DP.dp.toPx() }
        MeeshyAddPanelScrollRule.sections(marks.marks.map { it.section }, trackSpan, gapPx).forEach { section ->
            Text(
                text = section.label,
                color = sectionColor,
                fontSize = 9.sp,
                fontWeight = FontWeight.Medium,
                maxLines = 1,
                textAlign = TextAlign.End,
                modifier = Modifier
                    .width(SECTION_WIDTH_DP.dp)
                    .offset(
                        x = -(TRACK_INSET_DP + MeeshyAddPanelScrollRule.TRACK_WIDTH_DP + 1f).dp,
                        y = with(density) { (section.fraction * trackSpan).toDp() },
                    ),
            )
        }
        dragged?.let { index -> marks.marks.getOrNull(index) }?.let { mark ->
            Text(
                text = mark.label,
                color = Color.White,
                fontSize = 12.sp,
                fontWeight = FontWeight.SemiBold,
                maxLines = 1,
                modifier = Modifier
                    .wrapContentWidth(align = Alignment.End, unbounded = true)
                    .offset(
                        x = -(MeeshyAddPanelScrollRule.TOUCH_WIDTH_DP.dp + MeeshySpacing.xs),
                        y = with(density) { thumbTop.toDp() },
                    )
                    .background(tint, CircleShape)
                    .padding(horizontal = MeeshySpacing.smPlus, vertical = MeeshySpacing.xsPlus),
            )
        }
    }
}

/**
 * Un seul élément pour TalkBack : le nom de la poignée, le repère montré, et un réglage qui avance d'un repère à la fois
 * (iOS `accessibilityAdjustableAction`).
 */
private fun Modifier.semantics(marks: MeeshyAddPanelMarks, shown: Int?, count: Int): Modifier = clearAndSetSemantics {
    contentDescription = marks.label
    stateDescription = shown?.let { marks.marks.getOrNull(it)?.label }.orEmpty()
    progressBarRangeInfo = ProgressBarRangeInfo(
        current = (shown ?: 0).toFloat(),
        range = 0f..(count - 1).toFloat(),
        steps = (count - 2).coerceAtLeast(0),
    )
    setProgress { value ->
        val index = value.roundToInt().coerceIn(0, count - 1)
        marks.marks.getOrNull(index)?.let(marks.onMark)
        true
    }
}

private const val TRACK_INSET_DP = 4f
private const val SECTION_LINE_DP = 11f
private const val SECTION_WIDTH_DP =
    MeeshyAddPanelScrollRule.TOUCH_WIDTH_DP - TRACK_INSET_DP - MeeshyAddPanelScrollRule.TRACK_WIDTH_DP - 1f
