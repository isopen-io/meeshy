package me.meeshy.ui.component.kit

import androidx.compose.foundation.interaction.InteractionSource
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Shape
import me.meeshy.ui.theme.MeeshyRadius

/**
 * Un verre posé DERRIÈRE son contenu, pour un contenu qui déborde : [MeeshyGlass] découpe ce qu'il contient, et les badges
 * d'un avatar à contour sortent de sa cellule (#20532, #26878). Le contenu se sait toujours sur un verre.
 */
@Composable
public fun MeeshyGlassBackplate(
    modifier: Modifier = Modifier,
    shape: Shape = RoundedCornerShape(MeeshyRadius.xl),
    tone: MeeshyGlassTone = LocalMeeshyGlassTone.current,
    tint: Color? = null,
    interactionSource: InteractionSource? = null,
    content: @Composable BoxScope.() -> Unit,
) {
    Box(modifier) {
        MeeshyGlass(Modifier.matchParentSize(), shape = shape, tone = tone, tint = tint, interactionSource = interactionSource) {}
        ProvideMeeshyGlassNesting(nested = true) { content() }
    }
}
