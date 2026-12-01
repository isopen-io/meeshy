package me.meeshy.ui.component.kit

import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.rememberScrollState
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.BlendMode
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Paint
import androidx.compose.ui.graphics.drawscope.drawIntoCanvas
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import me.meeshy.ui.theme.MeeshyMediaChromeColors

/**
 * **La rangée qui défile** : le filet de sécurité de la loi d'ajustement, quand même 40 ne tient pas. Les boutons restent
 * à 40, séparés de 6, sous un fondu de 8 dp du côté où il en reste ; l'action principale n'y est jamais. Le fondu est un
 * MASQUE posé sur le dessin : il ne prend aucun toucher et ne change rien à l'accessibilité. Défiler ne redessine que lui.
 */
@Composable
internal fun MeeshyGlassPillScrollRow(content: @Composable () -> Unit) {
    val scroll = rememberScrollState()
    val isRightToLeft = LocalLayoutDirection.current == LayoutDirection.Rtl
    Row(
        modifier = Modifier
            .drawWithContent {
                val hasBefore = scroll.value > 0
                val hasAfter = scroll.value < scroll.maxValue
                if (!hasBefore && !hasAfter) {
                    drawContent()
                    return@drawWithContent
                }
                val fade = (MeeshyGlassPillRecipe.EDGE_FADE.dp.toPx() / size.width).coerceAtMost(HALF)
                val low = if (if (isRightToLeft) hasAfter else hasBefore) fade else 0f
                val high = if (if (isRightToLeft) hasBefore else hasAfter) fade else 0f
                drawIntoCanvas { it.saveLayer(Rect(0f, 0f, size.width, size.height), Paint()) }
                drawContent()
                drawRect(
                    brush = Brush.horizontalGradient(
                        0f to (if (low > 0f) Color.Transparent else MASK_OPAQUE),
                        low to MASK_OPAQUE,
                        (1f - high) to MASK_OPAQUE,
                        1f to (if (high > 0f) Color.Transparent else MASK_OPAQUE),
                    ),
                    blendMode = BlendMode.DstIn,
                )
                drawIntoCanvas { it.restore() }
            }
            .horizontalScroll(scroll),
        horizontalArrangement = Arrangement.spacedBy(MeeshyGlassPillRecipe.gap.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) { content() }
}

private const val HALF: Float = 0.5f

/** Un masque ne lit que l'opacité : n'importe quelle couleur pleine y fait. */
private val MASK_OPAQUE: Color = MeeshyMediaChromeColors.OnMedia
