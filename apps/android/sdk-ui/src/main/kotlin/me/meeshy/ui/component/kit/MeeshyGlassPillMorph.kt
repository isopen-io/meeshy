package me.meeshy.ui.component.kit

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.AnimationVector1D
import androidx.compose.animation.core.EaseInOut
import androidx.compose.animation.core.tween
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.unit.IntSize
import kotlin.math.roundToInt
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.launch

/** Ce que le morphisme sait de la taille qu'il montre : d'où il part, où il va, et le chemin entre les deux. */
private class MorphState(val progress: Animatable<Float, AnimationVector1D>) {
    var from: IntSize? = null
    var to: IntSize? = null

    /** La rangée était-elle montrée à la mesure précédente (nul : aucune mesure encore). */
    var rowShown: Boolean? = null

    /** Le changement en cours vient de la rangée qui se replie ou revient : le contenu suit le HAUT du verre. */
    var followsTop: Boolean = false

    fun shown(): IntSize? {
        val start = from ?: return null
        val end = to ?: return null
        val t = progress.value
        return IntSize(
            width = (start.width + (end.width - start.width) * t).roundToInt(),
            height = (start.height + (end.height - start.height) * t).roundToInt(),
        )
    }
}

/**
 * **Le morphisme du verre** : la taille du contenu pilote une taille affichée qui la rejoint en [millis], ancrée en bas et
 * au centre ; le contenu se met en page à sa taille naturelle, sans jamais être contraint par ce qu'on voit, puis il est
 * rogné à la forme du verre qui l'entoure. La première mesure ne joue rien. L'animation est interruptible : un
 * changement de taille en cours de route repart de la taille AFFICHÉE.
 *
 * Quand la rangée se replie ou revient ([rowShown] change), le contenu suit le HAUT du verre au lieu du bas : le dessus
 * descend avec le bord du verre qui se resserre, et la rangée qui revient se découvre par le bas, sans que le dessus saute
 * de la hauteur de la rangée (iOS anime la même position par l'animation implicite du morphisme). Un dessus qui paraît ou
 * change de taille garde l'ancrage en bas : la rangée ne bouge pas.
 *
 * Seule la taille s'anime, jamais le contenu ni son flou. La taille n'est lue qu'en phase de mise en page : le contenu ne se
 * recompose pas. Pendant iOS : `MeeshyGlassPillMorph`.
 */
@Composable
internal fun MeeshyGlassPillMorphing(
    millis: Int,
    rowShown: Boolean,
    modifier: Modifier = Modifier,
    content: @Composable () -> Unit,
) {
    val scope = rememberCoroutineScope()
    val state = remember { MorphState(Animatable(1f)) }
    val spec = remember(millis) { tween<Float>(durationMillis = millis, easing = EaseInOut) }
    Layout(content = content, modifier = modifier.clipToBounds()) { measurables, constraints ->
        val placeable = measurables.firstOrNull()?.measure(constraints)
        val target = IntSize(placeable?.width ?: 0, placeable?.height ?: 0)
        val rowToggled = state.rowShown.let { it != null && it != rowShown }
        state.rowShown = rowShown
        val current = state.shown()
        if (current == null) {
            state.from = target
            state.to = target
        } else if (target != state.to) {
            state.from = current
            state.to = target
            state.followsTop = rowToggled
            scope.launch(start = CoroutineStart.UNDISPATCHED) {
                state.progress.snapTo(0f)
                state.progress.animateTo(1f, spec)
            }
        }
        val shown = state.shown() ?: target
        val width = shown.width.coerceIn(constraints.minWidth, constraints.maxWidth)
        val height = shown.height.coerceIn(constraints.minHeight, constraints.maxHeight)
        layout(width, height) {
            if (placeable != null) {
                val y = if (state.followsTop) 0 else height - placeable.height
                placeable.place(x = (width - placeable.width) / 2, y = y)
            }
        }
    }
}
