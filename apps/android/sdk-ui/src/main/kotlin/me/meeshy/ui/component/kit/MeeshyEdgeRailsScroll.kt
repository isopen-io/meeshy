package me.meeshy.ui.component.kit

import androidx.compose.foundation.ScrollState
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawWithCache
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.BlendMode
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Paint
import androidx.compose.ui.graphics.drawscope.drawIntoCanvas
import androidx.compose.ui.unit.dp
import me.meeshy.ui.theme.MeeshyMediaChromeColors

/**
 * **Le fondu de bord d'un rail qui défile** : les boutons cachés s'effacent sur [MeeshyEdgeRailsRecipe.edgeFade] du bord
 * derrière lequel il en reste, jamais du côté déjà atteint, jamais quand tout tient. C'est un MASQUE posé sur ce qui défile,
 * jamais sur le verre : il ne prend aucun toucher et ne change rien à l'accessibilité. Défiler ne redessine que lui ; sans
 * débordement, aucun calque hors écran n'est ouvert. À poser AVANT `verticalScroll`. Pendant iOS : `MeeshyFadingScrollView`.
 */
internal fun Modifier.fadingVerticalEdges(scroll: ScrollState): Modifier = drawWithCache {
    val fade = if (size.height > 0f) (MeeshyEdgeRailsRecipe.edgeFade.dp.toPx() / size.height).coerceAtMost(HALF) else 0f
    val bounds = Rect(0f, 0f, size.width, size.height)
    val layerPaint = Paint()
    val bothEdges = edgeMask(top = fade, bottom = fade)
    val topEdge = edgeMask(top = fade, bottom = 0f)
    val bottomEdge = edgeMask(top = 0f, bottom = fade)
    onDrawWithContent {
        val hasBefore = scroll.value > 0
        val hasAfter = scroll.value < scroll.maxValue
        if (!hasBefore && !hasAfter) {
            drawContent()
            return@onDrawWithContent
        }
        val mask = when {
            hasBefore && hasAfter -> bothEdges
            hasBefore -> topEdge
            else -> bottomEdge
        }
        drawIntoCanvas { it.saveLayer(bounds, layerPaint) }
        drawContent()
        drawRect(brush = mask, blendMode = BlendMode.DstIn)
        drawIntoCanvas { it.restore() }
    }
}

private const val HALF: Float = 0.5f

/** Le masque d'un bord qui s'efface : opaque au milieu, transparent sur [top] en haut et [bottom] en bas (fractions). */
private fun edgeMask(top: Float, bottom: Float): Brush = Brush.verticalGradient(
    0f to (if (top > 0f) Color.Transparent else MASK_OPAQUE),
    top to MASK_OPAQUE,
    (1f - bottom) to MASK_OPAQUE,
    1f to (if (bottom > 0f) Color.Transparent else MASK_OPAQUE),
)

/** Un masque ne lit que l'opacité : n'importe quelle couleur pleine y fait. */
private val MASK_OPAQUE: Color = MeeshyMediaChromeColors.OnMedia
