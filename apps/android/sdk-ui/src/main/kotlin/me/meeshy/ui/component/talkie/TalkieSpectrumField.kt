package me.meeshy.ui.component.talkie

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.scaleIn
import androidx.compose.animation.scaleOut
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.unit.dp
import me.meeshy.sdk.model.relation.TalkieSpectrumFieldLaw
import me.meeshy.sdk.model.relation.TalkieWaveLaw
import me.meeshy.sdk.talkie.TalkieLevelMeter
import me.meeshy.sdk.talkie.TalkieLevelReading
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.theme.MeeshyPalette

public const val TALKIE_SPECTRUM_FIELD_TAG: String = "talkie.field"

private const val ENTRANCE_MS = 260
private const val EXIT_MS = 160
private val SPECTRUM = listOf(MeeshyPalette.Orange500, MeeshyPalette.Amber500, MeeshyPalette.Info, MeeshyPalette.Blue500)

/** Une image du champ : le niveau lissé du micro et l'horloge de la houle. */
@Immutable
private data class FieldFrame(val level: Float = 0f, val timeSeconds: Double = 0.0)

/**
 * LE CHAMP SPECTRAL DU TALKIE (#24075), iso `TalkieSpectrumField` (iOS) : posé en FOND d'un bloc, il prend la taille qu'on
 * lui donne, ne prend pas le doigt et se tait pour TalkBack. Tant que [shows], le spectre de ma voix naît petit depuis
 * [anchor] (le bouton que le doigt tient) et s'agrandit jusqu'au bloc entier, sous un voile à l'accent dont la force suit le
 * niveau.
 *
 * Le niveau est celui du micro ([meter], écrit par le fil audio) : rien n'est simulé. Il est relu à chaque image et n'est lu
 * QUE dans le dessin : le bloc qui porte le champ ne se recompose pas par échantillon. Animations coupées, ou avec un
 * [stillLevel] remis par l'hôte (photos) : un niveau fixe, dessiné une fois, et une entrée en fondu.
 */
@Composable
public fun TalkieSpectrumField(
    shows: Boolean,
    tint: Color,
    modifier: Modifier = Modifier,
    anchor: TransformOrigin = TransformOrigin.Center,
    meter: TalkieLevelReading = TalkieLevelMeter.outgoing,
    stillLevel: Float? = null,
) {
    val reduceMotion = LocalReduceMotion.current
    val isStill = reduceMotion || stillLevel != null
    AnimatedVisibility(
        visible = shows,
        modifier = modifier.clearAndSetSemantics { },
        enter = if (isStill) {
            fadeIn(tween(ENTRANCE_MS))
        } else {
            fadeIn(tween(ENTRANCE_MS)) + scaleIn(tween(ENTRANCE_MS), initialScale = TalkieSpectrumFieldLaw.ENTRANCE_SCALE, transformOrigin = anchor)
        },
        exit = if (isStill) {
            fadeOut(tween(EXIT_MS))
        } else {
            fadeOut(tween(EXIT_MS)) + scaleOut(tween(EXIT_MS), targetScale = TalkieSpectrumFieldLaw.ENTRANCE_SCALE, transformOrigin = anchor)
        },
    ) {
        if (isStill) {
            StillField(stillLevel ?: TalkieSpectrumFieldLaw.level(measured = 0f, isStill = true), tint)
        } else {
            LiveField(meter, tint)
        }
    }
}

@Composable
private fun StillField(level: Float, tint: Color) {
    val barWidth = with(LocalDensity.current) { BAR_WIDTH.toPx() }
    val gap = with(LocalDensity.current) { BAR_GAP.toPx() }
    Canvas(Modifier.fillMaxSize().testTag(TALKIE_SPECTRUM_FIELD_TAG)) { drawField(level, timeSeconds = 0.0, tint, barWidth, gap) }
}

@Composable
private fun LiveField(meter: TalkieLevelReading, tint: Color) {
    var frame by remember { mutableStateOf(FieldFrame()) }
    LaunchedEffect(meter) {
        val origin = System.nanoTime()
        while (true) {
            val now = nextFrameNanos(reduceMotion = false)
            frame = FieldFrame(TalkieWaveLaw.smoothed(frame.level, meter.level()), (now - origin) / 1e9)
        }
    }
    val barWidth = with(LocalDensity.current) { BAR_WIDTH.toPx() }
    val gap = with(LocalDensity.current) { BAR_GAP.toPx() }
    Canvas(Modifier.fillMaxSize().testTag(TALKIE_SPECTRUM_FIELD_TAG)) { drawField(frame.level, frame.timeSeconds, tint, barWidth, gap) }
}

private val BAR_WIDTH = 5.dp
private val BAR_GAP = 4.dp

/** Le voile à l'accent, puis le spectre en miroir sur toute la surface, du bord au bord. */
private fun DrawScope.drawField(level: Float, timeSeconds: Double, tint: Color, barWidth: Float, gap: Float) {
    drawRect(tint.copy(alpha = TalkieSpectrumFieldLaw.veilOpacity(level)))
    val count = TalkieWaveLaw.barCount(size.width, barWidth, gap)
    if (count <= 0) return
    val pitch = size.width / count
    val drawn = pitch * barWidth / (barWidth + gap)
    val heights = TalkieWaveLaw.mirroredBarHeights(level, count, timeSeconds, drawn, size.height)
    val brush = Brush.horizontalGradient(SPECTRUM, startX = 0f, endX = size.width)
    heights.forEachIndexed { index, height ->
        drawRoundRect(
            brush = brush,
            topLeft = Offset(index * pitch + (pitch - drawn) / 2, (size.height - height) / 2),
            size = Size(drawn, height),
            cornerRadius = CornerRadius(drawn / 2, drawn / 2),
            alpha = TalkieSpectrumFieldLaw.RIBBON_OPACITY,
        )
    }
}
