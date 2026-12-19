package me.meeshy.ui.component.kit

import androidx.compose.foundation.focusable
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.input.key.onKeyEvent
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.ProgressBarRangeInfo
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.disabled
import androidx.compose.ui.semantics.progressBarRangeInfo
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.setProgress
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Dp
import kotlin.math.roundToInt

/**
 * **La règle qui se touche** : 48 dp de haut autour de ses 18 dessinés. Toucher ou glisser y pose la tête (`onSeek`, au plus
 * une fois par instant), entre une paire `Editing(Playhead, true / false)`. Sans `onSeek`, elle est dessinée, inerte et absente
 * de l'arbre d'accessibilité. Ses paramètres ne changent pas pendant le glissé d'une barre : la règle ne se recompose pas à
 * chaque image. Avec `onSeek`, c'est un élément réglable au lecteur d'écran, d'un pas `step`.
 */
@Composable
internal fun FriseRuler(
    viewport: MeeshyTimelineFriseViewport,
    duration: Double,
    recipe: MeeshyTimelineFriseRecipe,
    themeInk: Color,
    laneWidth: Dp,
    canSeek: Boolean,
    step: Double,
    names: MeeshyTimelineFriseNames,
    timeText: (Double, MeeshyTimelineFriseTimeStyle) -> String,
    playhead: (() -> Double)?,
    controller: FriseController,
    modifier: Modifier = Modifier,
) {
    val density = LocalDensity.current
    val measurer = rememberTextMeasurer()
    val style = remember { friseLabelStyle() }
    val labelSize = with(density) { style.fontSize.toDp().value }
    val widest = MeeshyTimelineFriseRuler.estimatedLabelWidth(timeText(viewport.end, MeeshyTimelineFriseTimeStyle.Ruler).length, labelSize)
    val gap = MeeshyTimelineFriseRuler.labelGap(widest)
    val ticks = remember(viewport, laneWidth, gap) { MeeshyTimelineFriseRuler.ticks(viewport, laneWidth.value, gap) }
    val texts: List<String?> = remember(ticks, timeText) {
        ticks.map { tick ->
            if (tick.isMajor) timeText(tick.time, MeeshyTimelineFriseTimeStyle.Ruler).takeIf { it.isNotEmpty() } else null
        }
    }
    val labels: List<TextLayoutResult?> = remember(texts, style, density) {
        texts.map { text -> text?.let { measurer.measure(it, style, constraints = Constraints()) } }
    }
    val isEnabled = controller.inputs.isEnabled
    val range = 0f..duration.toFloat()
    val steps = if (step > 0) maxOf(0, (duration / step).roundToInt() - 1) else 0

    Box(
        modifier = modifier
            .fillMaxWidth()
            .height(MeeshyTimelineFriseRecipe.RULER_HEIGHT)
            .then(
                if (canSeek) {
                    Modifier.scrubbing(controller)
                } else {
                    Modifier
                },
            )
            .then(
                if (canSeek) {
                    Modifier.semantics {
                        val current = playhead?.invoke() ?: controller.lastSought
                        contentDescription = names.playhead
                        if (!isEnabled) disabled()
                        stateDescription = timeText(current, MeeshyTimelineFriseTimeStyle.Spoken)
                        progressBarRangeInfo = ProgressBarRangeInfo(current.toFloat().coerceIn(range), range, steps)
                        setProgress { target ->
                            controller.adjustPlayhead(playhead?.invoke() ?: controller.lastSought, target.toDouble())
                            true
                        }
                    }
                } else {
                    Modifier.clearAndSetSemantics {}
                },
            )
            .then(
                if (canSeek && isEnabled) {
                    Modifier
                        .onKeyEvent { event -> friseCommand(event)?.let { controller.rulerCommand(it); true } ?: false }
                        .focusable()
                        .onFocusChanged { state ->
                            if (state.isFocused) controller.focus = FriseFocus.Ruler
                            else if (controller.focus == FriseFocus.Ruler) controller.focus = null
                        }
                } else {
                    Modifier
                },
            )
            .drawBehind {
                if (controller.showsFocus && controller.focus == FriseFocus.Ruler) {
                    drawRoundRect(
                        color = recipe.focusColor(themeInk),
                        cornerRadius = CornerRadius(MeeshyTimelineFriseRecipe.RADIUS.toPx()),
                        style = Stroke(MeeshyTimelineFriseRecipe.FOCUS_RING_WIDTH.toPx()),
                    )
                }
            },
        contentAlignment = Alignment.Center,
    ) {
        FriseRulerCanvas(
            ticks = ticks,
            labels = labels,
            viewport = viewport,
            duration = duration,
            recipe = recipe,
            themeInk = themeInk,
            modifier = Modifier.fillMaxWidth().height(MeeshyTimelineFriseRecipe.RULER_DRAWN_HEIGHT),
        )
    }
}

/**
 * Toucher ou glisser la règle : la tête s'y pose dès la pose du doigt. Un pincement (lu avant, passe `Initial`) ou le système
 * qui prend le geste le rend sans écrire de plus ; la paire `Editing` se referme toujours. La fenêtre se lit à chaque doigt,
 * jamais à la création du geste : la règle ne le recommence pas quand la page tourne.
 */
private fun Modifier.scrubbing(controller: FriseController): Modifier = pointerInput(Unit) {
    awaitEachGesture {
        val down = awaitFirstDown()
        val width = size.width.toFloat()
        fun seek(x: Float) {
            if (width <= 0f) return
            val view = controller.visible
            val step = MeeshyTimelineFriseRuler.majorStep(view.span, width / density)
            controller.scrub(view.time(x.toDouble() / width), step)
        }
        try {
            seek(down.position.x)
            down.consume()
            while (true) {
                val event = awaitPointerEvent()
                val change = event.changes.firstOrNull { it.id == down.id } ?: break
                if (change.isConsumed || !change.pressed) break
                seek(change.position.x)
                change.consume()
            }
        } finally {
            controller.endScrub()
        }
    }
}
