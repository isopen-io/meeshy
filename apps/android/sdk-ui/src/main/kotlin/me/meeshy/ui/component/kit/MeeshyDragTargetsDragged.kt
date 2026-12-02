package me.meeshy.ui.component.kit

import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.graphicsLayer
import me.meeshy.ui.accessibility.LocalReduceMotion

/**
 * L'objet qu'on glisse, vu par l'hôte : au-dessus de la poubelle il se réduit à 0,57 et 75 % ; sur la duplication ou
 * ailleurs, il ne change pas. Seules l'échelle et l'opacité s'animent, en phase de dessin ; sous « réduire les animations »,
 * l'état se pose d'un coup. Jumeau iOS : `meeshyDragged(over:)`.
 */
@Composable
public fun Modifier.meeshyDragged(over: MeeshyDragTarget?): Modifier {
    val reduceMotion = LocalReduceMotion.current
    val scale = animateFloatAsState(
        targetValue = MeeshyDragTargetsRecipe.draggedScale(over),
        animationSpec = MeeshyDragTargetsRecipe.dragged(reduceMotion),
        label = "meeshyDraggedScale",
    )
    val opacity = animateFloatAsState(
        targetValue = MeeshyDragTargetsRecipe.draggedOpacity(over),
        animationSpec = MeeshyDragTargetsRecipe.dragged(reduceMotion),
        label = "meeshyDraggedOpacity",
    )
    return this.graphicsLayer {
        scaleX = scale.value
        scaleY = scale.value
        alpha = opacity.value.coerceIn(0f, 1f)
    }
}
