package me.meeshy.app.contacts.circles

import androidx.compose.animation.core.animate
import androidx.compose.foundation.gestures.detectVerticalDragGestures
import androidx.compose.foundation.layout.offset
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
import me.meeshy.sdk.model.relation.UnifiedMapPull
import me.meeshy.ui.accessibility.LocalReduceMotion

/** Ce qu'une rangée tirée perd d'opacité au bout de sa course (iso iOS : `1 - 0,4 × progression`). */
private const val PULL_FADE = 0.4f

/**
 * UN GLISSEMENT PROGRESSIF ET ANNULABLE (#22683), iso `UnifiedMapPull` (iOS) : ce qu'on tire suit le doigt image par image
 * ([downward] : vers le bas, sinon vers le haut) ; relâché avant les trois quarts de la course il revient sans effet, au-delà
 * il conclut ([onCommit]) en revenant aussi à sa place. Le geste se lit sur la place d'origine (le détecteur précède le
 * décalage), pour que suivre le doigt ne fausse pas la mesure du doigt ; la décision se prend sur le chemin du doigt, jamais
 * sur une image en retard. Sous « Réduire les animations », le retour est immédiat.
 */
@Composable
internal fun Modifier.unifiedMapPull(downward: Boolean, fades: Boolean = false, onCommit: () -> Unit): Modifier {
    val reduceMotion = LocalReduceMotion.current
    val scope = rememberCoroutineScope()
    var pull by remember { mutableFloatStateOf(0f) }
    val commit by rememberUpdatedState(onCommit)
    val sign = if (downward) 1 else -1
    return this
        .pointerInput(downward, reduceMotion) {
            var travelled = 0f
            var returning: Job? = null
            val settle: () -> Unit = {
                val from = pull
                returning?.cancel()
                returning = if (reduceMotion || from == 0f) {
                    pull = 0f
                    null
                } else {
                    scope.launch { animate(from, 0f) { value, _ -> pull = value } }
                }
            }
            detectVerticalDragGestures(
                onDragStart = {
                    returning?.cancel()
                    travelled = 0f
                },
                onDragEnd = {
                    val commits = UnifiedMapPull.commits(UnifiedMapPull.offset(0.0, travelled.toDouble()))
                    settle()
                    if (commits) commit()
                },
                onDragCancel = { settle() },
                onVerticalDrag = { change, amount ->
                    change.consume()
                    travelled += sign * amount / density
                    pull = UnifiedMapPull.offset(0.0, travelled.toDouble()).toFloat()
                },
            )
        }
        .offset { IntOffset(0, (sign * pull).dp.roundToPx()) }
        .then(if (fades) Modifier.graphicsLayer { alpha = 1f - PULL_FADE * UnifiedMapPull.progress(pull.toDouble()).toFloat() } else Modifier)
}
