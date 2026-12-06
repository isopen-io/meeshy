package me.meeshy.app.chat

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.tween
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.snapshotFlow
import androidx.compose.runtime.snapshots.Snapshot
import kotlinx.coroutines.flow.collectLatest
import me.meeshy.sdk.model.reading.focal.FocalMetrics

/**
 * L'opacité de l'heure et des coches des rangées plates (Script, Focal) : 1 pendant le défilement et les 900 ms qui
 * suivent, 0 au repos, en fondu. [revealed] n'est lu que par l'animation, jamais en composition : le fil qui la fournit
 * ne recompose pas au début ni à la fin d'un geste (#21924). La valeur rendue se lit au dessin.
 */
@Composable
internal fun rememberFlatMetaAlpha(revealed: () -> Boolean): () -> Float {
    val alpha = remember { Animatable(if (Snapshot.withoutReadObservation(revealed)) 1f else 0f) }
    val shown by rememberUpdatedState(revealed)
    LaunchedEffect(alpha) {
        snapshotFlow { shown() }.collectLatest { now ->
            alpha.animateTo(if (now) 1f else 0f, tween(FocalMetrics.Pill.FADE_DURATION_MS.toInt()))
        }
    }
    return remember(alpha) { { alpha.value } }
}
