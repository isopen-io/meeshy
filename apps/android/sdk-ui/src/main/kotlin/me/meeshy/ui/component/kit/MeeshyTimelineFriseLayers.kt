package me.meeshy.ui.component.kit

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.testTag
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.drawText
import androidx.compose.ui.text.font.FontWeight
import me.meeshy.ui.theme.MeeshyFontSize
import me.meeshy.ui.theme.MeeshySpacing

/** Les repères des témoins : ce que la frise dessine sans l'annoncer au lecteur d'écran. */
internal object MeeshyTimelineFriseTags {
    const val HINT: String = "friseHint"
    const val SNAP_LABEL: String = "friseSnapLabel"
    const val SNAP_LINE: String = "friseSnapLine"
    const val PLAYHEAD: String = "frisePlayhead"
    const val HANDLE_START: String = "friseHandleStart"
    const val HANDLE_END: String = "friseHandleEnd"
}

/** Le style des libellés de la règle : semi-gras, chasse fixe pour les chiffres, à la taille (relative) de la légende. */
internal fun friseLabelStyle(): TextStyle = TextStyle(
    fontSize = MeeshyFontSize.caption,
    fontWeight = FontWeight.SemiBold,
    fontFeatureSettings = "tnum",
)

/**
 * **La règle graduée, en UN `Canvas`** : traits mineurs et majeurs, libellés de l'hôte (ceux des bouts rentrés), et
 * l'ascenseur fin d'une frise zoomée. Une scène de deux heures n'y monte pas plus de vues qu'une de six secondes.
 */
@Composable
internal fun FriseRulerCanvas(
    ticks: List<MeeshyTimelineFriseRuler.Tick>,
    labels: List<TextLayoutResult?>,
    viewport: MeeshyTimelineFriseViewport,
    duration: Double,
    recipe: MeeshyTimelineFriseRecipe,
    themeInk: Color,
    modifier: Modifier = Modifier,
) {
    Canvas(modifier) {
        val width = size.width
        val majorHeight = MeeshyTimelineFriseRecipe.MAJOR_TICK_HEIGHT.toPx()
        val minorHeight = MeeshyTimelineFriseRecipe.MINOR_TICK_HEIGHT.toPx()
        val tickWidth = MeeshyTimelineFriseRecipe.TICK_WIDTH.toPx()
        val labelColor = recipe.labelColor(themeInk)
        ticks.forEachIndexed { index, tick ->
            val x = viewport.fraction(tick.time).toFloat() * width
            val height = if (tick.isMajor) majorHeight else minorHeight
            val left = (x - tickWidth / 2).coerceIn(0f, maxOf(0f, width - tickWidth))
            drawRect(recipe.tickColor(tick.isMajor, themeInk), Offset(left, size.height - height), Size(tickWidth, height))
            labels.getOrNull(index)?.let { label ->
                val centre = x.coerceIn(label.size.width / 2f, maxOf(label.size.width / 2f, width - label.size.width / 2f))
                drawText(label, color = labelColor, topLeft = Offset(centre - label.size.width / 2f, 0f))
            }
        }
        drawScrollBar(viewport, duration, recipe, themeInk)
    }
}

private fun DrawScope.drawScrollBar(
    viewport: MeeshyTimelineFriseViewport,
    duration: Double,
    recipe: MeeshyTimelineFriseRecipe,
    themeInk: Color,
) {
    if (!recipe.isZoomed || duration <= 0) return
    val height = MeeshyTimelineFriseRecipe.SCROLL_BAR_HEIGHT.toPx()
    val minimum = MeeshyTimelineFriseRecipe.SCROLL_BAR_MINIMUM_WIDTH.toPx()
    val barWidth = maxOf(minimum, (viewport.span / duration).toFloat() * size.width)
    drawRoundRect(
        color = recipe.scrollBarColor(themeInk),
        topLeft = Offset((viewport.start / duration).toFloat() * size.width, size.height - height),
        size = Size(barWidth, height),
        cornerRadius = CornerRadius(height / 2),
    )
}

/**
 * Le décor d'une barre choisie : le halo, l'anneau blanc et le liseré sombre. Le contenu de l'hôte est dessous, rogné par la
 * même forme. [alpha] se lit en phase de dessin : l'apparition (150 ms) ne recompose rien.
 */
internal fun Modifier.friseBarChrome(recipe: MeeshyTimelineFriseRecipe, alpha: () -> Float): Modifier =
    drawWithContent {
        drawContent()
        val visibility = alpha()
        if (visibility <= 0f) return@drawWithContent
        val radius = MeeshyTimelineFriseRecipe.RADIUS.toPx()
        val ring = MeeshyTimelineFriseRecipe.RING_WIDTH.toPx()
        val edge = MeeshyTimelineFriseRecipe.EDGE_WIDTH.toPx()
        val halo = MeeshyTimelineFriseRecipe.HALO_RADIUS.toPx()
        for (layer in HALO_LAYERS) {
            val spread = halo * layer.reach
            drawRoundRect(
                color = recipe.haloColor.copy(alpha = recipe.haloColor.alpha * layer.strength * visibility),
                topLeft = Offset(-spread, -spread),
                size = Size(size.width + 2 * spread, size.height + 2 * spread),
                cornerRadius = CornerRadius(radius + spread),
                style = Stroke(width = halo / HALO_LAYERS.size),
            )
        }
        drawRoundRect(
            color = recipe.markColor.copy(alpha = visibility),
            topLeft = Offset(ring / 2, ring / 2),
            size = Size(size.width - ring, size.height - ring),
            cornerRadius = CornerRadius(radius - ring / 2),
            style = Stroke(width = ring),
        )
        drawRoundRect(
            color = recipe.edgeColor.copy(alpha = recipe.edgeColor.alpha * visibility),
            cornerRadius = CornerRadius(radius),
            style = Stroke(width = edge),
        )
    }

/** Le halo : trois couronnes de plus en plus larges et pâles (aucun flou, aucun filtre). */
private class HaloLayer(val reach: Float, val strength: Float)

private val HALO_LAYERS = listOf(HaloLayer(0.17f, 0.6f), HaloLayer(0.5f, 0.3f), HaloLayer(0.83f, 0.12f))

/** Une poignée : un trait blanc de 10 dans le bout de la barre, à liseré sombre ; l'anneau de focus ne se montre qu'au clavier. */
internal fun DrawScope.drawFriseHandle(
    recipe: MeeshyTimelineFriseRecipe,
    left: Float,
    height: Float,
    showsFocusRing: Boolean,
    focusColor: Color,
) {
    val width = MeeshyTimelineFriseRecipe.HANDLE_WIDTH.toPx()
    val corner = CornerRadius(width / 2)
    drawRoundRect(recipe.markColor, Offset(left, 0f), Size(width, height), corner)
    drawRoundRect(recipe.edgeColor, Offset(left, 0f), Size(width, height), corner, Stroke(MeeshyTimelineFriseRecipe.EDGE_WIDTH.toPx()))
    if (showsFocusRing) {
        val ring = MeeshyTimelineFriseRecipe.FOCUS_RING_WIDTH.toPx()
        drawRoundRect(
            focusColor, Offset(left - ring, -ring), Size(width + 2 * ring, height + 2 * ring),
            CornerRadius(width / 2 + ring), Stroke(ring),
        )
    }
}

/** Le losange de l'atelier, blanc à bord sombre : une image clé, ou la coiffe de la tête. */
internal fun DrawScope.drawFriseDiamond(recipe: MeeshyTimelineFriseRecipe, centre: Offset, diameter: Float, border: Float) {
    val half = diameter / 2
    val path = Path().apply {
        moveTo(centre.x, centre.y - half)
        lineTo(centre.x + half, centre.y)
        lineTo(centre.x, centre.y + half)
        lineTo(centre.x - half, centre.y)
        close()
    }
    drawPath(path, recipe.markColor)
    drawPath(path, recipe.edgeColor, style = Stroke(border))
}

/** La tête : un trait blanc de 2 qui déborde, coiffé d'un losange de 14, à halo et liseré sombre. Jamais une cible : c'est la règle qui se touche. */
internal fun DrawScope.drawFrisePlayhead(recipe: MeeshyTimelineFriseRecipe, x: Float, top: Float, bottom: Float) {
    val cap = MeeshyTimelineFriseRecipe.PLAYHEAD_CAP.toPx()
    val line = MeeshyTimelineFriseRecipe.PLAYHEAD_WIDTH.toPx()
    val edge = MeeshyTimelineFriseRecipe.EDGE_WIDTH.toPx()
    val halo = MeeshyTimelineFriseRecipe.PLAYHEAD_HALO_RADIUS.toPx()
    val start = Offset(x, top + cap / 2)
    val end = Offset(x, bottom)
    drawLine(recipe.haloColor.copy(alpha = recipe.haloColor.alpha * 0.2f), start, end, strokeWidth = line + halo)
    drawLine(recipe.haloColor.copy(alpha = recipe.haloColor.alpha * 0.3f), start, end, strokeWidth = line + halo / 2)
    drawLine(recipe.edgeColor, start, end, strokeWidth = line + edge)
    drawLine(recipe.markColor, start, end, strokeWidth = line)
    drawFriseDiamond(recipe, Offset(x, top + cap / 2), cap, edge)
}

/** La ligne d'accroche : un pointillé, sur toute la hauteur — jaune sur une plaque de média, à l'encre du thème sur une feuille claire. */
internal fun DrawScope.drawFriseSnapLine(recipe: MeeshyTimelineFriseRecipe, themeInk: Color, x: Float, alpha: Float) {
    val width = MeeshyTimelineFriseRecipe.SNAP_LINE_WIDTH.toPx()
    drawLine(
        color = recipe.snapLineColor(themeInk).copy(alpha = alpha),
        start = Offset(x, 0f),
        end = Offset(x, size.height),
        strokeWidth = width,
        pathEffect = PathEffect.dashPathEffect(
            floatArrayOf(MeeshyTimelineFriseRecipe.SNAP_DASH.toPx(), MeeshyTimelineFriseRecipe.SNAP_GAP.toPx()),
        ),
    )
}

/** « aimanté · 9,0 s » : le texte de l'hôte sur une capsule jaune, encre sombre. */
@Composable
internal fun FriseSnapLabel(text: String, recipe: MeeshyTimelineFriseRecipe, modifier: Modifier = Modifier) {
    Text(
        text = text,
        modifier = modifier
            .clearAndSetSemantics { testTag = MeeshyTimelineFriseTags.SNAP_LABEL }
            .background(recipe.snapLabelFill, CircleShape)
            .padding(horizontal = MeeshySpacing.xsPlus, vertical = MeeshySpacing.xxs),
        color = recipe.snapLabelInk,
        style = TextStyle(fontSize = MeeshyFontSize.caption, fontWeight = FontWeight.ExtraBold, fontFeatureSettings = "tnum"),
        maxLines = 1,
        softWrap = false,
    )
}

/** L'invite muette « Pincer pour zoomer » : une puce de 34, en haut à droite. */
@Composable
internal fun FriseZoomHint(text: String, recipe: MeeshyTimelineFriseRecipe, themeInk: Color, modifier: Modifier = Modifier) {
    Box(
        modifier = modifier
            .clearAndSetSemantics { testTag = MeeshyTimelineFriseTags.HINT }
            .defaultMinSize(minHeight = MeeshyTimelineFriseRecipe.HINT_HEIGHT)
            .background(recipe.hintFill(themeInk), CircleShape)
            .padding(horizontal = MeeshySpacing.smPlus),
        contentAlignment = Alignment.Center,
    ) {
        Text(
            text = text,
            color = recipe.labelColor(themeInk),
            style = TextStyle(fontSize = MeeshyFontSize.caption, fontWeight = FontWeight.Medium),
            maxLines = 1,
            softWrap = false,
        )
    }
}
