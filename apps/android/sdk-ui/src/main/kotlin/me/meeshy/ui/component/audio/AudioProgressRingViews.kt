package me.meeshy.ui.component.audio

import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Stable
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.input.pointer.PointerInputScope
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.text
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import me.meeshy.sdk.model.accessibility.MotionSpecs
import me.meeshy.sdk.model.waveform.AudioCounterPlacement
import me.meeshy.sdk.model.waveform.AudioProgressRing
import me.meeshy.sdk.model.waveform.AudioRingPercentPlacement
import me.meeshy.ui.R
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.component.kit.MeeshyProgressRingWords
import me.meeshy.ui.haptics.rememberMeeshyHaptics
import me.meeshy.ui.theme.MeeshyMotion
import me.meeshy.ui.theme.MeeshyMotionToken
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.boundedScale

/** Le libellé de pourcentage posé à midi sur l'anneau d'un lecteur. */
public const val AUDIO_PROGRESS_RING_LABEL_TAG: String = "meeshy.audio.progress.ring.label"

/**
 * **L'anneau d'avancement d'un lecteur** ([AudioProgressRing]) : il entoure le bouton lecture/pause posé par [button],
 * part de midi et tourne dans le sens horaire. Le pourcentage se lit à midi, posé au-dessus de l'anneau ; avec [onFullscreen], le
 * toucher ouvre la vue plein écran, sinon il n'est qu'un libellé. [isLabelAnnounced] faux : le toucher reste servi mais le
 * lecteur d'écran ne l'entend pas (l'hôte porte déjà ce geste et cette valeur sur un autre nœud).
 *
 * [percentPlacement] dit où s'écrit le pourcentage, hôte par hôte comme iOS (#21856, [AudioRingPercentPlacement]) : au-dessus
 * en pastille (les hôtes sans pendant iOS), SOUS l'anneau en texte contouré (le lecteur, iOS `AudioPlayerPlayControl`),
 * à midi SUR le trait (l'échantillon de voix, iOS `MeeshyWavePlayer`), ou nulle part. [labelFraction] remplace la fraction
 * que le pourcentage écrit (un téléchargement qui compte, iOS `shownPercent`) ; `null` rendu par elle : aucun pourcentage.
 *
 * [fraction] est lue au DESSIN : l'arc avance sans recomposer le bouton, et le libellé ne change qu'au pourcentage entier.
 * [showsProgress] faux (téléchargement) retire l'anneau et son libellé sans déplacer le bouton ; [visibility], lue au
 * dessin, les estompe avec un bouton qui s'efface (le bouton central d'une vidéo).
 */
@Composable
internal fun AudioProgressRingFrame(
    fraction: () -> Double,
    discDiameter: Dp,
    accent: Color,
    ink: Color,
    isLive: Boolean,
    modifier: Modifier = Modifier,
    showsProgress: Boolean = true,
    onFullscreen: (() -> Unit)? = null,
    labelInk: Color = MeeshyPalette.White,
    isLabelAnnounced: Boolean = true,
    visibility: () -> Float = { 1f },
    percentPlacement: AudioRingPercentPlacement = AudioRingPercentPlacement.ABOVE,
    labelFraction: (() -> Double?)? = null,
    button: @Composable () -> Unit,
) {
    val labelBelow = percentPlacement == AudioRingPercentPlacement.BELOW
    val disc = discDiameter.value
    val currentFraction = rememberUpdatedState(fraction)
    val currentVisibility = rememberUpdatedState(visibility)
    val currentLabelFraction = rememberUpdatedState(labelFraction)
    val labelValue by remember {
        derivedStateOf {
            val shown = currentLabelFraction.value
            if (shown == null) AudioProgressRing.percent(currentFraction.value()) else shown()?.let(AudioProgressRing::percent)
        }
    }
    val ring = if (showsProgress) {
        Modifier.drawBehind {
            val stroke = AudioProgressRing.strokeDp(disc).dp.toPx()
            val radius = AudioProgressRing.radiusDp(disc).dp.toPx()
            val shown = currentVisibility.value().coerceIn(0f, 1f)
            drawCircle(color = ink.copy(alpha = AudioProgressRing.TRACK_ALPHA * shown), radius = radius, style = Stroke(width = stroke))
            drawArc(
                color = accent.copy(alpha = AudioProgressRing.arcAlpha(isLive) * shown),
                startAngle = AudioProgressRing.START_DEGREES,
                sweepAngle = AudioProgressRing.sweepDegrees(currentFraction.value()),
                useCenter = false,
                topLeft = Offset(center.x - radius, center.y - radius),
                size = Size(radius * 2f, radius * 2f),
                style = Stroke(width = stroke, cap = StrokeCap.Round),
            )
        }
    } else {
        Modifier
    }
    val showsLabel = percentPlacement != AudioRingPercentPlacement.NONE && (showsProgress || labelFraction != null)
    val outlined = percentPlacement == AudioRingPercentPlacement.BELOW || percentPlacement == AudioRingPercentPlacement.ON_STROKE
    val labelTap = if (showsLabel && onFullscreen != null) rememberLabelTap(onFullscreen, withHaptic = isLabelAnnounced) else null
    val labelHeight = if (outlined) AudioProgressRing.BELOW_LABEL_HEIGHT_DP else AudioProgressRing.LABEL_HEIGHT_DP
    val label: @Composable () -> Unit = {
        Box(Modifier.heightIn(min = labelHeight.dp), contentAlignment = Alignment.Center) {
            val shown = labelValue
            if (showsLabel && shown != null) {
                AudioProgressRingLabel(
                    percent = shown,
                    fill = accent,
                    ink = if (outlined) ink else labelInk,
                    isAnnounced = isLabelAnnounced,
                    tap = labelTap,
                    outlined = outlined,
                    modifier = Modifier.graphicsLayer { alpha = currentVisibility.value().coerceIn(0f, 1f) },
                )
            }
        }
    }
    Column(modifier, horizontalAlignment = Alignment.CenterHorizontally) {
        if (percentPlacement == AudioRingPercentPlacement.ABOVE) label()
        Box(
            modifier = Modifier
                .size(AudioProgressRing.diameterDp(disc).dp)
                .then(ring),
            contentAlignment = Alignment.Center,
        ) {
            button()
            if (percentPlacement == AudioRingPercentPlacement.ON_STROKE) {
                Box(Modifier.align(Alignment.TopCenter)) { label() }
            }
        }
        if (labelBelow) {
            Spacer(Modifier.height(AudioProgressRing.BELOW_LABEL_GAP_DP.dp))
            label()
        }
    }
}

/**
 * Le toucher du pourcentage. Le libellé se pose au-dessus ([AudioProgressRing.DISC_TOP_DP]) ou au-dessous de l'anneau : il ne couvre
 * jamais le bouton, donc son toucher ne prend jamais celui de lecture/pause. C'est un geste, pas une action de
 * sémantique : quand le libellé n'est pas annoncé, le lecteur d'écran n'y entend aucun bouton de plus.
 */
@Stable
private class AudioRingLabelTap(val open: () -> Unit) {
    var pressed: Boolean by mutableStateOf(false)
}

@Composable
private fun rememberLabelTap(onFullscreen: () -> Unit, withHaptic: Boolean): AudioRingLabelTap {
    val haptics = rememberMeeshyHaptics()
    val open = rememberUpdatedState(onFullscreen)
    val buzz = rememberUpdatedState(withHaptic)
    return remember {
        AudioRingLabelTap(
            open = {
                if (buzz.value) haptics.light()
                open.value()
            },
        )
    }
}

@Composable
private fun AudioProgressRingLabel(
    percent: Int,
    fill: Color,
    ink: Color,
    isAnnounced: Boolean,
    tap: AudioRingLabelTap?,
    modifier: Modifier = Modifier,
    outlined: Boolean = false,
) {
    val locale = LocalConfiguration.current.locales[0]
    val shown = remember(percent, locale) { MeeshyProgressRingWords.percentText(percent, locale) }
    val reduceMotion = LocalReduceMotion.current
    val pressScale by animateFloatAsState(
        targetValue = MotionSpecs.pressScale(tap?.pressed == true, MotionSpecs.PRESSABLE_SCALE, reduceMotion),
        animationSpec = MeeshyMotion.spec(MeeshyMotionToken.Rise, reduce = reduceMotion),
        label = "audioProgressRingLabelPress",
    )
    val said = if (tap == null || !isAnnounced) {
        Modifier.clearAndSetSemantics { }
    } else {
        val label = stringResource(R.string.media_audio_open_fullscreen, percent)
        val hint = stringResource(R.string.media_audio_open_fullscreen_hint)
        Modifier.semantics {
            contentDescription = label
            role = Role.Button
            onClick(label = hint) {
                tap.open()
                true
            }
        }
    }
    Box(
        modifier = modifier
            .testTag(AUDIO_PROGRESS_RING_LABEL_TAG)
            .then(if (tap == null) Modifier else Modifier.pointerInput(tap) { labelGesture(tap) })
            .graphicsLayer {
                scaleX = pressScale
                scaleY = pressScale
            }
            .then(said)
            .widthIn(min = AudioProgressRing.LABEL_MIN_WIDTH_DP.dp)
            .heightIn(min = (if (outlined) AudioProgressRing.BELOW_LABEL_HEIGHT_DP else AudioProgressRing.LABEL_HEIGHT_DP).dp),
        contentAlignment = Alignment.Center,
    ) {
        if (outlined) {
            Box(Modifier.clearAndSetSemantics { }) {
                AudioOutlinedText(
                    text = shown,
                    ink = ink,
                    outline = if (ink.luminance() > OUTLINE_INK_THRESHOLD) Color.Black else Color.White,
                    fontSize = AudioProgressRing.BELOW_LABEL_FONT_SP.sp.boundedScale(),
                )
            }
        } else {
            Text(
                text = shown,
                color = ink,
                fontFamily = FontFamily.Monospace,
                fontWeight = FontWeight.ExtraBold,
                fontSize = AudioProgressRing.LABEL_FONT_SP.sp.boundedScale(),
                maxLines = 1,
                softWrap = false,
                modifier = Modifier
                    .clearAndSetSemantics { }
                    .background(fill, CircleShape)
                    .padding(horizontal = LabelSidePadding),
            )
        }
    }
}

private suspend fun PointerInputScope.labelGesture(tap: AudioRingLabelTap) {
    detectTapGestures(
        onPress = {
            tap.pressed = true
            try {
                tryAwaitRelease()
            } finally {
                tap.pressed = false
            }
        },
        onTap = { tap.open() },
    )
}

/**
 * **Un texte à contour** ([AudioCounterPlacement]) : le trait à la couleur [outline], le remplissage à l'encre [ink],
 * pour rester lisible sur une barre jouée comme sur une barre à venir. Un seul nœud le dit au lecteur d'écran.
 */
@Composable
internal fun AudioOutlinedText(
    text: String,
    ink: Color,
    outline: Color,
    fontSize: TextUnit,
    modifier: Modifier = Modifier,
) {
    val strokePx = with(LocalDensity.current) { AudioCounterPlacement.OUTLINE_DP.dp.toPx() }
    val fill = remember(fontSize) {
        TextStyle(fontFamily = FontFamily.Monospace, fontWeight = FontWeight.SemiBold, fontSize = fontSize)
    }
    val contour = remember(fill, strokePx) {
        fill.copy(shadow = null, drawStyle = Stroke(width = strokePx, join = StrokeJoin.Round))
    }
    Box(modifier.clearAndSetSemantics { this.text = AnnotatedString(text) }, contentAlignment = Alignment.Center) {
        Text(text = text, color = outline, maxLines = 1, softWrap = false, style = contour)
        Text(text = text, color = ink, maxLines = 1, softWrap = false, style = fill)
    }
}

private val LabelSidePadding: Dp = 5.dp

private const val OUTLINE_INK_THRESHOLD = 0.5f
