package me.meeshy.ui.component.kit

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.wrapContentWidth
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.RoundRect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.layout
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import kotlin.math.ceil
import kotlin.math.floor
import kotlin.math.max
import kotlin.math.min
import me.meeshy.ui.theme.MeeshyFontSize
import me.meeshy.ui.theme.MeeshyRadius
import me.meeshy.ui.theme.MeeshySpacing

private const val SHADOW_FEATHER_FACTOR = 0.5f
private const val HANDLE_SHADOW_OFFSET_DP = 1f
private const val HUNDREDTHS = 100.0
private const val SHRINK_STEP = 0.92f

private fun Color.fade(alpha: Float): Color = copy(alpha = this.alpha * alpha)

/**
 * Les voiles et le liseré de la plage : des rectangles que seule la géométrie place, jamais un flou. Dessinés en phase de
 * dessin : la plage qui bouge repeint sans remesurer. Hors du geste, [start] et [end] glissent en 200 ms.
 */
internal fun DrawScope.drawTrimVeil(
    geometry: MeeshyTrimTrackGeometry,
    start: Double,
    end: Double,
    recipe: MeeshyTrimTrackRecipe,
    alpha: Float,
) {
    val xStart = geometry.x(start).dp.toPx()
    val xEnd = geometry.x(end).dp.toPx()
    val left = geometry.inset.dp.toPx()
    val right = (geometry.inset + geometry.width).dp.toPx()
    val veil = recipe.veilColor.fade(alpha)
    if (recipe.isRemoval) {
        drawRect(veil, Offset(xStart, 0f), Size(xEnd - xStart, size.height))
    } else {
        drawRect(veil, Offset(left, 0f), Size(xStart - left, size.height))
        drawRect(veil, Offset(xEnd, 0f), Size(right - xEnd, size.height))
    }
    val bar = MeeshyTrimTrackRecipe.FRAME_THICKNESS_DP.dp.toPx()
    val frame = recipe.handleColor.fade(alpha)
    drawRect(frame, Offset(xStart, 0f), Size(xEnd - xStart, bar))
    drawRect(frame, Offset(xStart, size.height - bar), Size(xEnd - xStart, bar))
}

/**
 * Une poignée : sa barre jaune au bord de la plage, arrondie vers l'extérieur, une prise sombre en son milieu. Elle se tient
 * HORS de la plage : son bord intérieur est la borne. [edge] est cette borne, en dp depuis le bord gauche de la piste.
 */
@Suppress("LongParameterList")
internal fun DrawScope.drawTrimHandle(
    part: MeeshyTrimTrackPart,
    edge: Float,
    recipe: MeeshyTrimTrackRecipe,
    gripHeight: Float,
    alpha: Float,
    showsFocusRing: Boolean,
) {
    if (alpha <= 0f) return
    val width = MeeshyTrimTrackRecipe.HANDLE_WIDTH_DP.dp.toPx()
    val radius = CornerRadius(MeeshyTrimTrackRecipe.RADIUS_DP.dp.toPx())
    val isStart = part == MeeshyTrimTrackPart.Start
    val left = if (isStart) edge.dp.toPx() - width else edge.dp.toPx()
    val outer = if (isStart) radius else CornerRadius.Zero
    val inner = if (isStart) CornerRadius.Zero else radius
    val path = Path().apply {
        addRoundRect(
            RoundRect(
                left = left, top = 0f, right = left + width, bottom = size.height,
                topLeftCornerRadius = outer, topRightCornerRadius = inner,
                bottomRightCornerRadius = inner, bottomLeftCornerRadius = outer,
            ),
        )
    }
    val shadow = recipe.handleShadowColor.fade(alpha)
    val feather = MeeshyTrimTrackRecipe.HANDLE_SHADOW_RADIUS_DP.dp.toPx()
    translate(top = HANDLE_SHADOW_OFFSET_DP.dp.toPx()) {
        drawPath(path, shadow.fade(SHADOW_FEATHER_FACTOR), style = Stroke(width = feather))
        drawPath(path, shadow)
    }
    drawPath(path, recipe.handleColor.fade(alpha))
    val gripWidth = MeeshyTrimTrackRecipe.GRIP_WIDTH_DP.dp.toPx()
    val grip = gripHeight.dp.toPx()
    drawRoundRect(
        color = recipe.gripColor.fade(alpha),
        topLeft = Offset(left + (width - gripWidth) / 2f, (size.height - grip) / 2f),
        size = Size(gripWidth, grip),
        cornerRadius = CornerRadius(MeeshyTrimTrackRecipe.GRIP_RADIUS_DP.dp.toPx()),
    )
    if (showsFocusRing) {
        val ring = MeeshyTrimTrackRecipe.FOCUS_RING_WIDTH_DP.dp.toPx()
        drawRoundRect(
            color = recipe.bedColor,
            topLeft = Offset(left + ring / 2f, ring / 2f),
            size = Size(width - ring, size.height - ring),
            cornerRadius = CornerRadius(MeeshyTrimTrackRecipe.GRIP_RADIUS_DP.dp.toPx()),
            style = Stroke(width = ring),
        )
    }
}

/** La tête de lecture : un trait blanc de 3 (4 tenue) et son halo, centré sur [x] (dp). Le halo est un dégradé, jamais un flou. */
internal fun DrawScope.drawTrimPlayhead(x: Float, width: Float, recipe: MeeshyTrimTrackRecipe, alpha: Float) {
    if (alpha <= 0f) return
    val line = width.dp.toPx()
    val halo = MeeshyTrimTrackRecipe.PLAYHEAD_HALO_RADIUS_DP.dp.toPx()
    val centre = x.dp.toPx()
    val reach = line / 2f + halo
    val haloColor = recipe.playheadHaloColor.fade(alpha)
    drawRect(
        brush = Brush.horizontalGradient(
            0f to haloColor.copy(alpha = 0f),
            0.5f to haloColor,
            1f to haloColor.copy(alpha = 0f),
            startX = centre - reach,
            endX = centre + reach,
        ),
        topLeft = Offset(centre - reach, 0f),
        size = Size(reach * 2f, size.height),
    )
    drawRoundRect(
        color = recipe.playheadColor.fade(alpha),
        topLeft = Offset(centre - line / 2f, 0f),
        size = Size(line, size.height),
        cornerRadius = CornerRadius(MeeshyTrimTrackRecipe.GRIP_RADIUS_DP.dp.toPx()),
    )
}

/**
 * La loupe de précision : une règle de la SEULE fenêtre visible (un trait par 10 ms, un grand par 100 ms) qui défile sous un
 * trait fixe au centre — jamais la piste dilatée entière. [scale] est en dp par seconde.
 */
internal fun DrawScope.drawTrimLoupe(
    anchor: Double,
    scale: Float,
    duration: Double,
    recipe: MeeshyTrimTrackRecipe,
    alpha: Float,
) {
    drawRect(recipe.loupeColor.fade(alpha))
    val widthDp = size.width / density
    val window = MeeshyTrimTrackRule(duration = duration, minimumSpan = 0.001).precisionWindow(anchor, widthDp, scale)
    val first = ceil(max(0.0, window.start) * HUNDREDTHS).toInt()
    val last = floor(min(duration, window.endInclusive) * HUNDREDTHS).toInt()
    val tickWidth = MeeshyTrimTrackRecipe.TICK_WIDTH_DP.dp.toPx()
    for (hundredth in first..last) {
        val isMajor = hundredth % 10 == 0
        val tick = size.height * (if (isMajor) MeeshyTrimTrackRecipe.MAJOR_TICK_FRACTION else MeeshyTrimTrackRecipe.MINOR_TICK_FRACTION)
        val x = size.width / 2f + ((hundredth / HUNDREDTHS - anchor) * scale).toFloat().dp.toPx()
        drawRect(recipe.tickColor(isMajor).fade(alpha), Offset(x, size.height - tick), Size(tickWidth, tick))
    }
    val line = MeeshyTrimTrackRecipe.CENTER_LINE_WIDTH_DP.dp.toPx()
    drawRect(recipe.handleColor.fade(alpha), Offset(size.width / 2f - line / 2f, 0f), Size(line, size.height))
}

/**
 * Le relevé sous la piste : le début, la durée gardée au centre (prioritaire), la fin. Une ligne, chiffres à chasse fixe,
 * chaque texte se réduit jusqu'à 70 % avant de rogner. Masqué au lecteur d'écran : la piste porte les valeurs. Son opacité
 * ([chromeAlpha]) est lue au dessin : le fondu de la loupe ne recompose pas la piste. La réduction ne repart de zéro que si
 * la LONGUEUR du texte change : à chasse fixe, un temps qui avance ne refait pas la cascade à chaque seconde.
 */
@Composable
internal fun MeeshyTrimTrackReadout(
    start: String,
    kept: String,
    end: String,
    recipe: MeeshyTrimTrackRecipe,
    isDark: Boolean,
    chromeAlpha: () -> Float,
    modifier: Modifier = Modifier,
) {
    val ink = recipe.readoutColor(isDark)
    Row(
        modifier = modifier
            .fillMaxWidth()
            .padding(horizontal = MeeshyTrimTrackRecipe.HANDLE_WIDTH_DP.dp)
            .graphicsLayer { alpha = chromeAlpha() }
            .clearAndSetSemantics {},
        horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.sm),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        ReadoutText(start, ink, FontWeight.SemiBold, TextAlign.Start, Modifier.weight(1f))
        ReadoutText(kept, recipe.keptColor(isDark), FontWeight.SemiBold, TextAlign.Center, Modifier.wrapContentWidth())
        ReadoutText(end, ink, FontWeight.SemiBold, TextAlign.End, Modifier.weight(1f))
    }
}

@Composable
private fun ReadoutText(text: String, color: Color, weight: FontWeight, align: TextAlign, modifier: Modifier) {
    var scale by remember(text.length) { mutableFloatStateOf(1f) }
    Text(
        text = text,
        modifier = modifier,
        color = color,
        maxLines = 1,
        softWrap = false,
        textAlign = align,
        style = TextStyle(fontSize = MeeshyFontSize.small * scale, fontWeight = weight, fontFeatureSettings = "tnum"),
        onTextLayout = { layout ->
            if (layout.didOverflowWidth && scale > MeeshyTrimTrackRecipe.READOUT_SHRINK) {
                scale = max(MeeshyTrimTrackRecipe.READOUT_SHRINK, scale * SHRINK_STEP)
            }
        },
    )
}

/** Le temps de la poignée tenue en précision, lu au millième dans une capsule au-dessus de la piste. */
@Composable
internal fun MeeshyTrimTrackPreciseCapsule(text: String, recipe: MeeshyTrimTrackRecipe, modifier: Modifier = Modifier) {
    val gap = MeeshySpacing.xs
    Text(
        text = text,
        modifier = modifier
            .layout { measurable, constraints ->
                val placeable = measurable.measure(constraints)
                layout(placeable.width, placeable.height) { placeable.place(IntOffset(0, -(placeable.height + gap.roundToPx()))) }
            }
            .clip(RoundedCornerShape(MeeshyRadius.pill))
            .background(recipe.capsuleColor)
            .padding(horizontal = MeeshySpacing.sm, vertical = MeeshySpacing.xxs)
            .clearAndSetSemantics {},
        color = recipe.capsuleInk,
        maxLines = 1,
        softWrap = false,
        style = TextStyle(fontSize = MeeshyFontSize.small, fontWeight = FontWeight.Bold, fontFeatureSettings = "tnum"),
    )
}
