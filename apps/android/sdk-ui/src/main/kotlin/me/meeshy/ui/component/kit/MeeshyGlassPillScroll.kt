package me.meeshy.ui.component.kit

import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.rememberScrollState
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawWithCache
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
 * MASQUE posé sur le dessin : il ne prend aucun toucher et ne change rien à l'accessibilité. Défiler ne redessine que lui, sans rien allouer : calque et masques sont mis en cache à la taille.
 */
@Composable
internal fun MeeshyGlassPillScrollRow(content: @Composable () -> Unit) {
    val scroll = rememberScrollState()
    val isRightToLeft = LocalLayoutDirection.current == LayoutDirection.Rtl
    Row(
        modifier = Modifier
            .drawWithCache {
                val fade = (MeeshyGlassPillRecipe.EDGE_FADE.dp.toPx() / size.width).coerceAtMost(HALF)
                val bounds = Rect(0f, 0f, size.width, size.height)
                val layerPaint = Paint()
                val bothEdges = edgeMask(low = fade, high = fade)
                val lowEdge = edgeMask(low = fade, high = 0f)
                val highEdge = edgeMask(low = 0f, high = fade)
                onDrawWithContent {
                    val hasBefore = scroll.value > 0
                    val hasAfter = scroll.value < scroll.maxValue
                    if (!hasBefore && !hasAfter) {
                        drawContent()
                        return@onDrawWithContent
                    }
                    val fadesLow = if (isRightToLeft) hasAfter else hasBefore
                    val fadesHigh = if (isRightToLeft) hasBefore else hasAfter
                    val mask = when {
                        fadesLow && fadesHigh -> bothEdges
                        fadesLow -> lowEdge
                        else -> highEdge
                    }
                    drawIntoCanvas { it.saveLayer(bounds, layerPaint) }
                    drawContent()
                    drawRect(brush = mask, blendMode = BlendMode.DstIn)
                    drawIntoCanvas { it.restore() }
                }
            }
            .horizontalScroll(scroll),
        horizontalArrangement = Arrangement.spacedBy(MeeshyGlassPillRecipe.gap.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) { content() }
}

private const val HALF: Float = 0.5f

/** Le masque d'un bord qui s'efface : opaque au milieu, transparent sur [low] au début et [high] à la fin (fractions). */
private fun edgeMask(low: Float, high: Float): Brush = Brush.horizontalGradient(
    0f to (if (low > 0f) Color.Transparent else MASK_OPAQUE),
    low to MASK_OPAQUE,
    (1f - high) to MASK_OPAQUE,
    1f to (if (high > 0f) Color.Transparent else MASK_OPAQUE),
)

/** Un masque ne lit que l'opacité : n'importe quelle couleur pleine y fait. */
private val MASK_OPAQUE: Color = MeeshyMediaChromeColors.OnMedia
