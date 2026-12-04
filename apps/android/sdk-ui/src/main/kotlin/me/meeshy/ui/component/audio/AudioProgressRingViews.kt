package me.meeshy.ui.component.audio

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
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
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalViewConfiguration
import androidx.compose.ui.platform.ViewConfiguration
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.text
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.DpSize
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import me.meeshy.sdk.model.waveform.AudioCounterPlacement
import me.meeshy.sdk.model.waveform.AudioProgressRing
import me.meeshy.ui.R
import me.meeshy.ui.component.kit.MeeshyProgressRingWords
import me.meeshy.ui.haptics.rememberMeeshyHaptics
import me.meeshy.ui.motion.pressable
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.boundedScale

/** Le libellé de pourcentage posé à midi sur l'anneau d'un lecteur. */
public const val AUDIO_PROGRESS_RING_LABEL_TAG: String = "meeshy.audio.progress.ring.label"

/**
 * **L'anneau d'avancement d'un lecteur** ([AudioProgressRing]) : il entoure le bouton lecture/pause posé par [button],
 * part de midi et tourne dans le sens horaire. Le pourcentage se lit à midi, sur l'anneau ; avec [onFullscreen], le
 * toucher ouvre la vue plein écran, sinon il n'est qu'un libellé. [isLabelAnnounced] faux : le toucher reste servi mais le
 * lecteur d'écran ne l'entend pas (l'hôte porte déjà ce geste et cette valeur sur un autre nœud). La cible du libellé ne
 * s'élargit qu'en largeur : élargie en hauteur, elle recouvrirait le centre du bouton et lui prendrait son toucher.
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
    Box(modifier, contentAlignment = Alignment.TopCenter) {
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
                onFullscreen = onFullscreen,
                modifier = Modifier.graphicsLayer { alpha = currentVisibility.value().coerceIn(0f, 1f) },
            )
        }
    }
}

@Composable
private fun AudioProgressRingLabel(
    percent: Int,
    fill: Color,
    ink: Color,
    isAnnounced: Boolean,
    onFullscreen: (() -> Unit)?,
    modifier: Modifier = Modifier,
) {
    val locale = LocalConfiguration.current.locales[0]
    val shown = remember(percent, locale) { MeeshyProgressRingWords.percentText(percent, locale) }
    val gesture = if (onFullscreen == null) {
        Modifier.clearAndSetSemantics { }
    } else if (!isAnnounced) {
        val open = rememberUpdatedState(onFullscreen)
        Modifier
            .pressable()
            .pointerInput(Unit) { detectTapGestures { open.value() } }
            .clearAndSetSemantics { }
    } else {
        val haptics = rememberMeeshyHaptics()
        val label = stringResource(R.string.media_audio_open_fullscreen, percent)
        val hint = stringResource(R.string.media_audio_open_fullscreen_hint)
        Modifier
            .pressable()
            .clickable(onClickLabel = hint, role = Role.Button) {
                haptics.light()
                onFullscreen()
            }
            .semantics { contentDescription = label }
    }
    val base = LocalViewConfiguration.current
    val narrow = remember(base) {
        object : ViewConfiguration by base {
            override val minimumTouchTargetSize: DpSize =
                DpSize(base.minimumTouchTargetSize.width, AudioProgressRing.LABEL_HEIGHT_DP.dp)
        }
    }
    CompositionLocalProvider(LocalViewConfiguration provides narrow) {
        Box(
            modifier = modifier
                .testTag(AUDIO_PROGRESS_RING_LABEL_TAG)
                .then(gesture)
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
