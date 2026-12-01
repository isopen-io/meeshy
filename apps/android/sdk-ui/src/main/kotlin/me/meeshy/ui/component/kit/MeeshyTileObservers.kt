package me.meeshy.ui.component.kit

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.AnimationSpec
import androidx.compose.animation.core.snap
import androidx.compose.animation.core.tween
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.filter
import kotlinx.coroutines.launch

/**
 * Le défilement de la bande, lu depuis son état et jamais depuis la composition : le décalage depuis le début du contenu
 * (en px), qui vaut `index × pas + décalage de la première visible` parce que toutes les vignettes ont la même largeur.
 * Les distances sont LOGIQUES (du début vers la fin) : elles valent en RTL, où le défilement est miroité.
 */
internal fun LazyListState.scrolledPx(pitchPx: Float): Float = firstVisibleItemIndex * pitchPx + firstVisibleItemScrollOffset

/** Les bords d'une bande : le contenu est connu (largeur fixe × nombre), la fenêtre est mesurée ; inconnue (0), elle ne cache rien. */
internal fun tileEdgesOf(contentPx: Float, viewportPx: Float, scrolledPx: Float): MeeshyScrollEdges =
    if (viewportPx <= 0f) MeeshyScrollEdges.None else MeeshyScrollEdges.of(content = contentPx, viewport = viewportPx, offset = scrolledPx)

/**
 * Les deux estompes de la bande : elles s'animent sur 150 ms et ne changent qu'au seuil de [MeeshyScrollEdges] ; défiler ne
 * redessine que le masque (`fadingEdges` lit les valeurs en phase de dessin). Jamais en grille.
 */
@Composable
internal fun rememberTileEdgeFades(
    list: LazyListState,
    geometry: MeeshyTileStripGeometry,
    density: Density,
    reduceMotion: Boolean,
): EdgeFades {
    val fades = remember { EdgeFades(Animatable(0f), Animatable(0f)) }
    val latest = rememberUpdatedState(geometry)
    LaunchedEffect(list, reduceMotion, density) {
        val spec: AnimationSpec<Float> = if (reduceMotion) snap() else tween(durationMillis = MeeshyTileRecipe.EDGE_FADE_MILLIS)
        snapshotFlow {
            val current = latest.value
            val pitchPx = with(density) { current.pitch.dp.toPx() }
            val contentPx = with(density) { current.contentWidth.dp.toPx() }
            tileEdgesOf(contentPx, list.layoutInfo.viewportSize.width.toFloat(), list.scrolledPx(pitchPx))
        }.collectLatest { edges ->
            coroutineScope {
                launch { fades.start.animateTo(if (edges.start) 1f else 0f, spec) }
                launch { fades.end.animateTo(if (edges.end) 1f else 0f, spec) }
            }
        }
    }
    return fades
}

/**
 * Ce que la bande dit à l'hôte du défilement, sans le recomposer : la plage visible (un rappel seulement quand elle change)
 * et « en cours / au repos » (au repos quand le défilement s'est arrêté depuis `REST_MILLIS`). La tâche de repos s'annule
 * quand l'écran est quitté, ou qu'un nouveau mouvement la relance : rien n'est retenu. Sans rappel à servir, rien ne tourne.
 */
@Composable
internal fun MonitorTileScroll(
    list: LazyListState,
    geometry: MeeshyTileStripGeometry,
    density: Density,
    onVisibleRange: ((IntRange?) -> Unit)?,
    onScrollingChange: ((Boolean) -> Unit)?,
) {
    val latestGeometry = rememberUpdatedState(geometry)
    val latestRange = rememberUpdatedState(onVisibleRange)
    val latestScrolling = rememberUpdatedState(onScrollingChange)
    if (onVisibleRange != null) {
        LaunchedEffect(list, density) {
            val tracker = MeeshyTileVisibleRangeTracker()
            snapshotFlow {
                val current = latestGeometry.value
                val pitchPx = with(density) { current.pitch.dp.toPx() }
                val offsetDp = list.scrolledPx(pitchPx) / density.density
                val viewportPx = list.layoutInfo.viewportSize.width
                viewportPx to current.visibleRange(offsetDp, viewportPx / density.density)
            }.filter { (viewportPx, _) -> viewportPx > 0 }.collect { (_, range) -> if (tracker.reports(range)) latestRange.value?.invoke(range) }
        }
    }
    if (onScrollingChange != null) {
        LaunchedEffect(list) {
            var isScrolling = false
            snapshotFlow { list.isScrollInProgress }.collectLatest { moving ->
                if (moving) {
                    if (!isScrolling) {
                        isScrolling = true
                        latestScrolling.value?.invoke(true)
                    }
                } else {
                    delay(MeeshyTileRecipe.REST_MILLIS.toLong())
                    if (isScrolling) {
                        isScrolling = false
                        latestScrolling.value?.invoke(false)
                    }
                }
            }
        }
    }
}

/**
 * Des clés stables et sûres pour les vignettes d'une rangée paresseuse : Compose n'accepte comme clé que ce qu'un `Bundle`
 * sait garder, et l'identifiant d'une vignette est opaque. Chaque identifiant reçoit un entier, une fois, qui ne se réutilise
 * jamais : une vignette qui change de place garde sa clé. Les identifiants partis sont oubliés.
 */
internal class MeeshyTileKeys<T> {
    private val keys: MutableMap<T, Int> = HashMap()
    private var next: Int = 0

    fun of(id: T): Int = keys.getOrPut(id) { next++ }

    fun retain(ids: Collection<T>) {
        keys.keys.retainAll(ids.toHashSet())
    }
}
