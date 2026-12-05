package me.meeshy.ui.component.audio

import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.waitForUpOrCancellation
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Stable
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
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
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.onSizeChanged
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
 * part de midi et tourne dans le sens horaire. Le pourcentage se lit à midi, sur l'anneau ; avec [onFullscreen], le
 * toucher ouvre la vue plein écran, sinon il n'est qu'un libellé. [isLabelAnnounced] faux : le toucher reste servi mais le
 * lecteur d'écran ne l'entend pas (l'hôte porte déjà ce geste et cette valeur sur un autre nœud).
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
    button: @Composable () -> Unit,
) {
    val disc = discDiameter.value
    val currentFraction = rememberUpdatedState(fraction)
    val currentVisibility = rememberUpdatedState(visibility)
    val percent by remember { derivedStateOf { AudioProgressRing.percent(currentFraction.value()) } }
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
    val labelTap = if (showsProgress && onFullscreen != null) rememberLabelTap(onFullscreen, withHaptic = isLabelAnnounced) else null
    Box(modifier.then(labelTap?.gesture ?: Modifier), contentAlignment = Alignment.TopCenter) {
        Box(
            modifier = Modifier
                .padding(top = AudioProgressRing.labelReserveDp(disc).dp)
                .size(AudioProgressRing.diameterDp(disc).dp)
                .then(ring),
            contentAlignment = Alignment.Center,
        ) {
            button()
        }
        if (showsProgress) {
            AudioProgressRingLabel(
                percent = percent,
                fill = accent,
                ink = labelInk,
                isAnnounced = isLabelAnnounced,
                tap = labelTap,
                modifier = Modifier.graphicsLayer { alpha = currentVisibility.value().coerceIn(0f, 1f) },
            )
        }
    }
}

/**
 * Le toucher du pourcentage, lu par le CADRE de l'anneau : le libellé chevauche le bouton, et une cible posée sur lui
 * prendrait le toucher du bouton. Le cadre garde donc pour lui tout appui qui commence dans la bande du libellé (sa
 * hauteur, sur toute la largeur de l'anneau) et laisse le reste au bouton.
 */
@Stable
private class AudioRingLabelTap(val open: () -> Unit) {
    var bandHeightPx: Int by mutableIntStateOf(0)
    var pressed: Boolean by mutableStateOf(false)
    var gesture: Modifier = Modifier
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
        ).also { tap ->
            tap.gesture = Modifier.pointerInput(tap) {
                awaitEachGesture {
                    val down = awaitFirstDown(requireUnconsumed = false, pass = PointerEventPass.Initial)
                    if (down.position.y >= tap.bandHeightPx) return@awaitEachGesture
                    down.consume()
                    tap.pressed = true
                    val up = try {
                        waitForUpOrCancellation(pass = PointerEventPass.Initial)
                    } finally {
                        tap.pressed = false
                    }
                    if (up != null) {
                        up.consume()
                        tap.open()
                    }
                }
            }
        }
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
            .then(if (tap == null) Modifier else Modifier.onSizeChanged { tap.bandHeightPx = it.height })
            .graphicsLayer {
                scaleX = pressScale
                scaleY = pressScale
            }
            .then(said)
            .widthIn(min = AudioProgressRing.LABEL_MIN_WIDTH_DP.dp)
            .heightIn(min = AudioProgressRing.LABEL_HEIGHT_DP.dp),
        contentAlignment = Alignment.Center,
    ) {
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
