package me.meeshy.ui.component.kit

import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.snap
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.size
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.ProgressBarRangeInfo
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.progressBarRangeInfo
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import java.util.Locale
import me.meeshy.ui.R
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.theme.MeeshyMediaChromeColors
import me.meeshy.ui.theme.MeeshyTheme

/** La teinte de l'arc : l'encre du ton (par défaut), une couleur unie (un accent, le rouge de la prise) ou un dégradé. */
public sealed interface MeeshyProgressRingTint {
    public data object Ink : MeeshyProgressRingTint
    public data class Solid(val color: Color) : MeeshyProgressRingTint
    public data class Gradient(val colors: List<Color>) : MeeshyProgressRingTint
}

/**
 * **L'anneau de progression (K09)** : un seul anneau dit où en est une opération en vol. Une piste, un arc qui avance
 * depuis midi dans le sens horaire, et au centre un chiffre ou ce que l'hôte y pose ([center]).
 *
 * Agnostique : [progress] est une fraction 0…1 (`null` = indéterminé), [label] le nom de l'opération déjà traduit (`null`
 * = décoratif, sort de l'arbre d'accessibilité), [valueText] remplace la valeur dite. Aucun geste : l'anneau ne se touche
 * pas. Sous « réduire les animations » l'arc saute à sa valeur et le balayage reste à midi. Jumeau iOS :
 * `MeeshyProgressRing`.
 */
@Composable
public fun MeeshyProgressRing(
    progress: Float?,
    label: String?,
    modifier: Modifier = Modifier,
    valueText: String? = null,
    diameter: Dp = 44.dp,
    tint: MeeshyProgressRingTint = MeeshyProgressRingTint.Ink,
    showsPercent: Boolean = true,
    sweeps: Boolean = false,
    scrim: Boolean = false,
    increasedContrast: Boolean = false,
    tone: MeeshyGlassTone? = null,
    center: (@Composable () -> Unit)? = null,
) {
    val reduceMotion = LocalReduceMotion.current
    val resolvedTone = tone ?: LocalMeeshyGlassTone.current
    val locale = LocalConfiguration.current.locales[0]
    val values = MeeshyProgressRingRecipe.resolve(
        progress = progress,
        diameter = diameter.value,
        sweeps = sweeps,
        showsPercent = showsPercent,
        hasCenter = center != null,
        tone = resolvedTone,
        reduceMotion = reduceMotion,
        increasedContrast = increasedContrast,
    )
    val ink = inkColor(values.ink)
    val busyWord = stringResource(R.string.kit_progress_ring_busy)
    val spoken = MeeshyProgressRingWords.spokenValue(values.percent, valueText, busyWord, locale)
    val semantics = if (label == null) {
        Modifier.clearAndSetSemantics { }
    } else {
        Modifier.clearAndSetSemantics {
            contentDescription = label
            stateDescription = spoken
            progressBarRangeInfo = values.fraction
                ?.let { ProgressBarRangeInfo(current = it, range = 0f..1f) }
                ?: ProgressBarRangeInfo.Indeterminate
        }
    }
    Box(
        modifier = modifier.size(diameter).then(semantics),
        contentAlignment = Alignment.Center,
    ) {
        if (scrim) {
            Canvas(Modifier.size(diameter)) { drawCircle(MeeshyMediaChromeColors.Scrim) }
        }
        RingTrack(values = values, tint = tint, ink = ink)
        if (!values.isIndeterminate) {
            AnimatedArc(values = values, tint = tint, ink = ink, reduceMotion = reduceMotion, diameter = diameter)
        }
        if (values.sweeps) {
            SweepArc(values = values, tint = tint, ink = ink, diameter = diameter)
        }
        RingCenter(values = values, center = center, ink = ink, text = digitsText(values, locale))
    }
}

/** Le décompte (K09, mode décompte) : diamètre 34, part qui reste en arc, aucun chiffre, valeur dite = temps qui reste. */
@Composable
public fun MeeshyProgressRing(
    countdown: MeeshyProgressRingCountdown,
    label: String?,
    modifier: Modifier = Modifier,
    valueText: String? = null,
    tint: MeeshyProgressRingTint = MeeshyProgressRingTint.Ink,
    tone: MeeshyGlassTone? = null,
    center: (@Composable () -> Unit)? = null,
) {
    val words = MeeshyProgressRingCountdownWords(
        continuous = stringResource(R.string.kit_progress_ring_countdown_continuous),
        over = stringResource(R.string.kit_progress_ring_countdown_over),
        minutes = { stringResource(R.string.kit_progress_ring_countdown_minutes, it) },
        hours = { hours, minutes -> stringResource(R.string.kit_progress_ring_countdown_hours, hours, minutes) },
    )
    MeeshyProgressRing(
        progress = countdown.fraction,
        label = label,
        modifier = modifier,
        valueText = valueText ?: MeeshyProgressRingWords.countdownValue(countdown, words),
        diameter = MeeshyProgressRingCountdown.DIAMETER_DP.dp,
        tint = tint,
        showsPercent = false,
        tone = tone,
        center = center,
    )
}

@Composable
private fun inkColor(ink: MeeshyProgressRingInk): Color = when (ink) {
    MeeshyProgressRingInk.OnMedia -> MeeshyMediaChromeColors.OnMedia
    MeeshyProgressRingInk.ThemeInk -> MeeshyTheme.tokens.textPrimary
}

private fun trackColor(tint: MeeshyProgressRingTint, ink: Color): Color = when (tint) {
    MeeshyProgressRingTint.Ink -> ink
    is MeeshyProgressRingTint.Solid -> tint.color
    is MeeshyProgressRingTint.Gradient -> tint.colors.firstOrNull() ?: ink
}

private fun arcBrush(tint: MeeshyProgressRingTint, ink: Color): Brush = when (tint) {
    MeeshyProgressRingTint.Ink -> SolidColor(ink)
    is MeeshyProgressRingTint.Solid -> SolidColor(tint.color)
    is MeeshyProgressRingTint.Gradient -> Brush.sweepGradient(tint.colors)
}

@Composable
private fun RingTrack(values: MeeshyProgressRingValues, tint: MeeshyProgressRingTint, ink: Color) {
    Canvas(Modifier.size(values.diameterDp.dp)) {
        drawCircle(
            color = trackColor(tint, ink).copy(alpha = values.trackOpacity),
            radius = values.radiusDp.dp.toPx(),
            style = Stroke(width = values.strokeDp.dp.toPx()),
        )
    }
}

@Composable
private fun AnimatedArc(
    values: MeeshyProgressRingValues,
    tint: MeeshyProgressRingTint,
    ink: Color,
    reduceMotion: Boolean,
    diameter: Dp,
) {
    val animated by animateFloatAsState(
        targetValue = values.arcFraction,
        animationSpec = if (reduceMotion) {
            snap<Float>()
        } else {
            tween<Float>(durationMillis = MeeshyProgressRingRecipe.TRANSITION_DURATION_MILLIS, easing = LinearEasing)
        },
        label = "progress-ring-arc",
    )
    Canvas(Modifier.size(diameter)) {
        drawArcSegment(fraction = animated, startDegrees = START_DEGREES, values = values, brush = arcBrush(tint, ink))
    }
}

@Composable
private fun SweepArc(values: MeeshyProgressRingValues, tint: MeeshyProgressRingTint, ink: Color, diameter: Dp) {
    if (values.spins) {
        SpinningSweep(values = values, brush = arcBrush(tint, ink), diameter = diameter)
    } else {
        Canvas(Modifier.size(diameter)) {
            drawArcSegment(MeeshyProgressRingRecipe.SWEEP_FRACTION, START_DEGREES, values, arcBrush(tint, ink))
        }
    }
}

@Composable
private fun SpinningSweep(values: MeeshyProgressRingValues, brush: Brush, diameter: Dp) {
    val turn by rememberInfiniteTransition(label = "progress-ring-sweep").animateFloat(
        initialValue = 0f,
        targetValue = 1f,
        animationSpec = infiniteRepeatable(
            animation = tween(durationMillis = MeeshyProgressRingRecipe.SWEEP_DURATION_MILLIS, easing = LinearEasing),
        ),
        label = "progress-ring-sweep-turn",
    )
    Canvas(Modifier.size(diameter)) {
        drawArcSegment(MeeshyProgressRingRecipe.SWEEP_FRACTION, START_DEGREES + turn * FULL_TURN_DEGREES, values, brush)
    }
}

@Composable
private fun RingCenter(values: MeeshyProgressRingValues, center: (@Composable () -> Unit)?, ink: Color, text: String?) {
    if (center != null) {
        Box(Modifier.size(values.innerDiameterDp.dp), contentAlignment = Alignment.Center) { center() }
    } else if (text != null && values.digitSizeSp != null) {
        ScaledDigits(text = text, sizeSp = values.digitSizeSp, ink = ink, innerDiameterDp = values.innerDiameterDp)
    }
}

@Composable
private fun ScaledDigits(text: String, sizeSp: Float, ink: Color, innerDiameterDp: Float) {
    var scale by remember(text) { mutableFloatStateOf(1f) }
    Text(
        text = text,
        modifier = Modifier.size(innerDiameterDp.dp),
        style = TextStyle(
            color = ink,
            fontSize = (sizeSp * scale).sp,
            fontWeight = FontWeight.Bold,
            fontFeatureSettings = TABULAR_FIGURES,
            textAlign = TextAlign.Center,
        ),
        maxLines = 1,
        softWrap = false,
        onTextLayout = { result ->
            if (result.didOverflowWidth && scale > MeeshyProgressRingRecipe.DIGITS_MIN_SCALE) {
                scale = (scale * SHRINK_STEP).coerceAtLeast(MeeshyProgressRingRecipe.DIGITS_MIN_SCALE)
            }
        },
    )
}

private fun digitsText(values: MeeshyProgressRingValues, locale: Locale): String? =
    values.digits?.let { MeeshyProgressRingWords.digitsText(it, values.showsSign, locale) }

private fun DrawScope.drawArcSegment(
    fraction: Float,
    startDegrees: Float,
    values: MeeshyProgressRingValues,
    brush: Brush,
) {
    val radius = values.radiusDp.dp.toPx()
    val inset = Offset(size.width / 2f - radius, size.height / 2f - radius)
    drawArc(
        brush = brush,
        startAngle = startDegrees,
        sweepAngle = FULL_TURN_DEGREES * fraction,
        useCenter = false,
        topLeft = inset,
        size = Size(radius * 2f, radius * 2f),
        style = Stroke(width = values.strokeDp.dp.toPx(), cap = StrokeCap.Round),
    )
}

private const val START_DEGREES: Float = -90f
private const val FULL_TURN_DEGREES: Float = 360f
private const val SHRINK_STEP: Float = 0.9f
private const val TABULAR_FIGURES: String = "tnum"
