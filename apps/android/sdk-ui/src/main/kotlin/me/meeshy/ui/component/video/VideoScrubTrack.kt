package me.meeshy.ui.component.video

import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.input.pointer.positionChange
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.ProgressBarRangeInfo
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.progressBarRangeInfo
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.setProgress
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import me.meeshy.sdk.model.fullscreen.VideoScrubThumb
import me.meeshy.sdk.model.waveform.AudioCounterPlacement
import me.meeshy.sdk.model.waveform.AudioScrubLaw
import me.meeshy.sdk.model.waveform.ScrubEvent
import me.meeshy.ui.R
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.component.audio.AudioOutlinedText
import me.meeshy.ui.component.fullscreen.LocalFullscreenChromeInteractive
import me.meeshy.ui.haptics.rememberMeeshyHaptics
import me.meeshy.ui.theme.MeeshyMediaChromeColors
import me.meeshy.ui.theme.MeeshyMotion
import me.meeshy.ui.theme.MeeshyMotionToken
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.boundedScale

/** La piste où l'on se déplace dans une vidéo plein écran. */
public const val VIDEO_SCRUB_TRACK_TAG: String = "meeshy.video.viewer.scrub"

/**
 * **La piste d'une vidéo plein écran** : on s'y déplace au doigt ([onScrub] pendant le glissement, [onScrubEnd] à la
 * levée ; un simple toucher vise aussi), un pouce marque la position et grossit sous le doigt, le temps écoulé s'y lit en texte à contour, au centre, et la durée une fois, au
 * bout. Les changements sont consommés : le glissement ne ferme pas la vidéo et ne tourne pas une page. Quand le chrome
 * s'efface ([LocalFullscreenChromeInteractive] faux), la piste ne capte plus aucun geste.
 *
 * [fraction] est lue au dessin : l'avancée ne recompose rien.
 */
@Composable
internal fun VideoScrubTrack(
    fraction: () -> Float,
    elapsedLabel: String,
    durationLabel: String,
    onScrub: (Double) -> Unit,
    onScrubEnd: (Double) -> Unit,
    modifier: Modifier = Modifier,
) {
    val interactive = LocalFullscreenChromeInteractive.current
    val rtl = LocalLayoutDirection.current == LayoutDirection.Rtl
    val haptics = rememberMeeshyHaptics()
    val label = stringResource(R.string.audio_player_waveform)
    val value = stringResource(R.string.kit_wave_player_position, elapsedLabel, durationLabel)
    val currentScrub = rememberUpdatedState(onScrub)
    val currentEnd = rememberUpdatedState(onScrubEnd)
    val currentRtl = rememberUpdatedState(rtl)
    val currentFraction = rememberUpdatedState(fraction)
    var pressed by remember { mutableStateOf(false) }
    val thumbScale = animateFloatAsState(
        targetValue = VideoScrubThumb.scale(pressed),
        animationSpec = MeeshyMotion.spec(MeeshyMotionToken.Rise, reduce = LocalReduceMotion.current),
        label = "videoScrubThumb",
    )
    val gesture = if (!interactive) {
        Modifier
    } else {
        Modifier.pointerInput(Unit) {
            awaitEachGesture {
                val down = awaitFirstDown(requireUnconsumed = false)
                val width = size.width.toFloat()
                fun target(x: Float) = AudioScrubLaw.fraction(x, width, currentRtl.value)
                down.consume()
                var last = target(down.position.x)
                currentScrub.value(last)
                var end: ScrubEvent = ScrubEvent.Cancel
                pressed = true
                try {
                    while (true) {
                        val event = awaitPointerEvent(PointerEventPass.Main)
                        val change = event.changes.firstOrNull { it.id == down.id } ?: break
                        if (change.positionChange() != Offset.Zero) {
                            last = target(change.position.x)
                            currentScrub.value(last)
                        }
                        change.consume()
                        if (!change.pressed) {
                            end = ScrubEvent.Up
                            break
                        }
                    }
                } finally {
                    pressed = false
                }
                if (AudioScrubLaw.hapticOnEnd(end)) haptics.light()
                currentEnd.value(last)
            }
        }
    }
    Row(
        modifier = modifier.fillMaxWidth(),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.sm),
    ) {
        Box(
            modifier = Modifier
                .weight(1f)
                .height(TRACK_BAND_HEIGHT)
                .testTag(VIDEO_SCRUB_TRACK_TAG)
                .semantics {
                    contentDescription = label
                    stateDescription = value
                    progressBarRangeInfo = ProgressBarRangeInfo(currentFraction.value().coerceIn(0f, 1f), 0f..1f)
                    setProgress { wanted ->
                        currentEnd.value(wanted.toDouble().coerceIn(0.0, 1.0))
                        true
                    }
                }
                .then(gesture),
            contentAlignment = Alignment.Center,
        ) {
            Canvas(Modifier.fillMaxWidth().height(TRACK_BAND_HEIGHT)) {
                val thickness = TRACK_THICKNESS.toPx()
                val top = (size.height - thickness) / 2f
                val radius = CornerRadius(thickness / 2f, thickness / 2f)
                drawRoundRect(color = MeeshyMediaChromeColors.MediaHairline, topLeft = Offset(0f, top), size = Size(size.width, thickness), cornerRadius = radius)
                val played = size.width * currentFraction.value().coerceIn(0f, 1f)
                if (played > 0f) {
                    val left = if (rtl) size.width - played else 0f
                    drawRoundRect(color = MeeshyMediaChromeColors.OnMedia, topLeft = Offset(left, top), size = Size(played, thickness), cornerRadius = radius)
                }
                drawCircle(
                    color = MeeshyMediaChromeColors.OnMedia,
                    radius = VideoScrubThumb.RADIUS_DP.dp.toPx() * thumbScale.value,
                    center = Offset(VideoScrubThumb.centerX(currentFraction.value(), size.width, rtl), size.height / 2f),
                )
            }
            AudioOutlinedText(
                text = elapsedLabel,
                ink = MeeshyMediaChromeColors.OnMedia,
                outline = MeeshyMediaChromeColors.MediaBackdrop,
                fontSize = AudioCounterPlacement.fontSp(isCompact = false).sp.boundedScale(),
                modifier = Modifier.clearAndSetSemantics { },
            )
        }
        Text(
            text = durationLabel,
            color = MeeshyMediaChromeColors.OnMediaSecondary,
            style = MaterialTheme.typography.labelSmall,
            maxLines = 1,
            modifier = Modifier.clearAndSetSemantics { },
        )
    }
}

private val TRACK_BAND_HEIGHT = 32.dp
private val TRACK_THICKNESS = 4.dp
