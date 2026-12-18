package me.meeshy.app.chat.appearance

import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow

/**
 * La distance que le fil a défilée, en px, positive quand ses messages MONTENT à l'écran (#24363) : ce que suit, au quart,
 * une tuile droite du fond. Elle ne se lit QUE dans le bloc d'une couche (`graphicsLayer`) : un défilement met à jour
 * une propriété de couche, jamais la composition.
 */
@Stable
internal class ThreadBackdropDrift {
    var distancePx: Float by mutableFloatStateOf(0f)
        private set

    fun advance(deltaPx: Int) {
        if (deltaPx != 0) distancePx += deltaPx
    }
}

/** La position d'un élément visible de la liste : sa clé et son décalage LOGIQUE (depuis le début de la liste). */
internal data class ThreadScrollAnchor(val key: Any, val offset: Int)

/**
 * Pourquoi une ANCRE, et pas un total de défilement : une `LazyColumn` ne connaît pas sa position absolue (ses lignes
 * n'ont pas toutes la même hauteur et la plupart ne sont pas mesurées). On suit donc un élément visible d'une image à la
 * suivante : de combien son décalage a bougé est exactement de combien le contenu a bougé — glissé, élan, saut programmé
 * (`animateScrollToItem`) et message arrivé en bas compris. Quand l'ancre quitte l'écran d'une image à l'autre (un saut
 * lointain), le pas vaut zéro : le fond ne saute pas, et la boucle de la tuile rend la reprise invisible.
 *
 * Les décalages de `LazyListItemInfo` sont LOGIQUES : sous `reverseLayout` (le fil, ancré en bas), ils se comptent
 * depuis le BAS. Le sens se rétablit donc par [reverseLayout].
 */
internal object ThreadScrollDistance {

    /** De combien le contenu est MONTÉ à l'écran entre l'image de [previous] et celle de [visible], en px. */
    fun upwardDelta(previous: ThreadScrollAnchor?, visible: List<ThreadScrollAnchor>, reverseLayout: Boolean): Int {
        val before = previous ?: return 0
        val now = visible.firstOrNull { it.key == before.key } ?: return 0
        val forward = before.offset - now.offset
        return if (reverseLayout) -forward else forward
    }
}

/** Alimente [drift] depuis [listState] : une lecture de la disposition par image, hors composition. */
@Composable
internal fun TrackThreadBackdropDrift(listState: LazyListState, drift: ThreadBackdropDrift) {
    LaunchedEffect(listState, drift) {
        var anchor: ThreadScrollAnchor? = null
        snapshotFlow { listState.layoutInfo }.collect { info ->
            val visible = info.visibleItemsInfo.map { ThreadScrollAnchor(it.key, it.offset) }
            drift.advance(ThreadScrollDistance.upwardDelta(anchor, visible, info.reverseLayout))
            anchor = visible.firstOrNull()
        }
    }
}
