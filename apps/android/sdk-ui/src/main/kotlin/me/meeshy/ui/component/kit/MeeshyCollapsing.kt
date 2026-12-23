package me.meeshy.ui.component.kit

import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.layout.layout
import kotlin.math.roundToInt

/**
 * Une rangée qui cède sa place peu à peu : [share] vaut 1 quand elle est entière, 0 quand elle a disparu. La part se lit au
 * placement : un geste qui la fait varier ne recompose rien. À 0, la rangée n'est plus posée — ni touchable, ni lue par
 * TalkBack — mais reste composée.
 */
public fun Modifier.collapsing(share: () -> Float): Modifier = clipToBounds().layout { measurable, constraints ->
    val placeable = measurable.measure(constraints)
    val shown = share().coerceIn(0f, 1f)
    val height = (placeable.height * shown).roundToInt()
    layout(placeable.width, height) {
        if (height > 0) placeable.placeWithLayer(0, 0) { alpha = shown }
    }
}
