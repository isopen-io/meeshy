package me.meeshy.ui.component.audio

import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import me.meeshy.sdk.model.waveform.AudioRingPercentPlacement
import me.meeshy.sdk.model.waveform.AudioRingHost
import me.meeshy.sdk.model.accessibility.AdjustDirection
import me.meeshy.sdk.model.fullscreen.AudioFullscreenSpeed
import me.meeshy.sdk.model.media.PlaybackSpeed
import me.meeshy.ui.R
import me.meeshy.sdk.model.waveform.AudioProgressRing
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.accessibility.meeshyAdjustable
import me.meeshy.ui.component.chrome.MeeshyGlassSurface
import me.meeshy.ui.component.fullscreen.AudioOutputPicker
import me.meeshy.ui.component.fullscreen.FullscreenChromeButton
import me.meeshy.ui.component.fullscreen.FullscreenChromeDimens
import me.meeshy.ui.component.fullscreen.FullscreenChromeTone
import me.meeshy.ui.component.kit.MeeshyGlassButton
import me.meeshy.ui.component.kit.MeeshyGlassButtonHaptic
import me.meeshy.ui.component.kit.MeeshyGlassButtonSize
import me.meeshy.ui.component.kit.MeeshyGlassTone
import me.meeshy.ui.haptics.rememberMeeshyHaptics
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.motion.bounceOnTap
import me.meeshy.ui.motion.meeshyContentTransform
import me.meeshy.ui.motion.meeshyPopIn
import me.meeshy.ui.motion.meeshyPopOut
import me.meeshy.ui.motion.pressable
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme

/** Le diamètre du bouton de lecture du plein écran audio (iOS 56 pt). */
public val AudioFullscreenPlayDiameter: androidx.compose.ui.unit.Dp = 56.dp

/**
 * **Le transport du plein écran audio** (iOS `AudioFullscreenPage.transport`) : la pastille de vitesse — un palier par
 * toucher ([AudioFullscreenSpeed]), ajustable au balayage de TalkBack —, −10 s, la lecture (56 dp avec son anneau
 * d'avancement, roue pendant le chargement), +10 s, et la sortie audio. Chaque geste appelle [onInteraction], qui relance l'effacement du chrome.
 */
@Composable
public fun AudioFullscreenTransport(
    speed: PlaybackSpeed,
    isPlaying: Boolean,
    isLoading: Boolean,
    accent: Color,
    onSpeedChange: (PlaybackSpeed) -> Unit,
    onSkip: (Double) -> Unit,
    onPlayPause: () -> Unit,
    modifier: Modifier = Modifier,
    showsOutput: Boolean = true,
    progress: Double = 0.0,
    onInteraction: () -> Unit = {},
) {
    val haptics = rememberMeeshyHaptics()
    Row(
        modifier = modifier,
        horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.sm),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        AudioFullscreenSpeedChip(
            speed = speed,
            accent = accent,
            onSpeedChange = { next ->
                onInteraction()
                haptics.light()
                onSpeedChange(next)
            },
        )
        FullscreenChromeButton(
            icon = MeeshyIcons.Replay10,
            label = stringResource(R.string.media_skipBack10s),
            onClick = {
                onInteraction()
                haptics.light()
                onSkip(-SKIP_SECONDS)
            },
            tone = FullscreenChromeTone.Adaptive,
        )
        AudioFullscreenPlayButton(
            isPlaying = isPlaying,
            isLoading = isLoading,
            accent = accent,
            progress = progress,
            onClick = {
                onInteraction()
                haptics.light()
                onPlayPause()
            },
        )
        FullscreenChromeButton(
            icon = MeeshyIcons.Forward10,
            label = stringResource(R.string.media_skipForward10s),
            onClick = {
                onInteraction()
                haptics.light()
                onSkip(SKIP_SECONDS)
            },
            tone = FullscreenChromeTone.Adaptive,
        )
        AudioOutputPicker(tone = FullscreenChromeTone.Adaptive, isCaptureShielded = !showsOutput)
    }
}

/** La pastille de vitesse : son libellé est la vitesse, TalkBack l'augmente ou la diminue d'un palier. */
@Composable
internal fun AudioFullscreenSpeedChip(
    speed: PlaybackSpeed,
    accent: Color,
    onSpeedChange: (PlaybackSpeed) -> Unit,
    modifier: Modifier = Modifier,
) {
    val steps = AudioFullscreenSpeed.steps
    val position = steps.indexOf(speed).coerceAtLeast(0).toFloat()
    val description = stringResource(R.string.media_audio_speed_cycle, speed.label)
    val tint = if (speed == PlaybackSpeed.X1_0) null else accent.copy(alpha = CHIP_TINT_ALPHA)
    val widest = remember(steps) { PlaybackSpeed.widestLabel(steps) }
    Box(
        modifier = modifier
            .defaultMinSize(minWidth = FullscreenChromeDimens.tapTarget, minHeight = FullscreenChromeDimens.tapTarget)
            .pressable()
            .clip(RoundedCornerShape(percent = 50))
            .clickable(role = Role.Button) { onSpeedChange(AudioFullscreenSpeed.next(speed)) }
            .meeshyAdjustable(
                value = position,
                range = 0f..(steps.size - 1).toFloat(),
                valueLabel = speed.label,
                onAdjust = { direction ->
                    onSpeedChange(
                        when (direction) {
                            AdjustDirection.INCREMENT -> AudioFullscreenSpeed.next(speed)
                            AdjustDirection.DECREMENT -> AudioFullscreenSpeed.previous(speed)
                        },
                    )
                },
            )
            .semantics { contentDescription = description },
        contentAlignment = Alignment.Center,
    ) {
        MeeshyGlassSurface(
            modifier = Modifier.defaultMinSize(minWidth = FullscreenChromeDimens.discDiameter, minHeight = FullscreenChromeDimens.discDiameter),
            shape = RoundedCornerShape(percent = 50),
            tint = tint,
        ) {
            SpeedLabel(
                label = speed.label,
                widest = widest,
                ink = MeeshyTheme.tokens.textPrimary,
                style = MaterialTheme.typography.labelMedium.copy(fontWeight = FontWeight.Bold, fontFamily = FontFamily.Monospace),
                modifier = Modifier.align(Alignment.Center).padding(horizontal = MeeshySpacing.sm),
            )
        }
    }
}

/**
 * Le bouton de lecture : un disque de verre du kit teinté par l'accent, cerclé de l'avancement ([AudioProgressRing]) dans
 * les 56 dp de son encombrement. Le pourcentage se lit à midi sur l'anneau ; on est déjà en plein écran, il ne se touche
 * pas. Lecture, pause et roue de chargement s'échangent par le rebond Meeshy.
 */
@Composable
internal fun AudioFullscreenPlayButton(
    isPlaying: Boolean,
    isLoading: Boolean,
    accent: Color,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    progress: Double = 0.0,
) {
    val reduceMotion = LocalReduceMotion.current
    val label = if (isPlaying) stringResource(R.string.media_pauseAudio) else stringResource(R.string.media_playAudio)
    val waits = rememberLoadingIsDue(isLoading)
    val glyph = if (waits) PlayGlyph.Loading else if (isPlaying) PlayGlyph.Pause else PlayGlyph.Play
    AudioProgressRingFrame(
        fraction = { progress },
        discDiameter = MeeshyGlassButtonSize.S48.diameterDp.dp,
        accent = accent,
        ink = MeeshyTheme.tokens.textPrimary,
        isLive = true,
        modifier = modifier.bounceOnTap(),
        percentPlacement = AudioRingPercentPlacement.of(AudioRingHost.FULLSCREEN),
    ) {
        MeeshyGlassButton(
            label = label,
            onClick = onClick,
            size = MeeshyGlassButtonSize.S48,
            tone = MeeshyGlassTone.Theme,
            value = if (waits) stringResource(R.string.kit_progress_ring_busy) else null,
            tint = accent,
            haptic = MeeshyGlassButtonHaptic.None,
        ) { glyphSize ->
            AnimatedContent(
                targetState = glyph,
                transitionSpec = { meeshyContentTransform(reduceMotion, meeshyPopIn(reduceMotion) togetherWith meeshyPopOut(reduceMotion)) },
                contentAlignment = Alignment.Center,
                label = "audioFullscreenPlayGlyph",
            ) { shown ->
                when (shown) {
                    PlayGlyph.Loading -> CircularProgressIndicator(color = LocalContentColor.current, strokeWidth = 2.dp, modifier = Modifier.size(glyphSize))
                    PlayGlyph.Pause -> Icon(imageVector = MeeshyIcons.Pause, contentDescription = null, modifier = Modifier.size(glyphSize))
                    PlayGlyph.Play -> Icon(imageVector = MeeshyIcons.Play, contentDescription = null, modifier = Modifier.size(glyphSize))
                }
            }
        }
    }
}

private enum class PlayGlyph { Play, Pause, Loading }

private const val SKIP_SECONDS = 10.0
private const val CHIP_TINT_ALPHA = 0.6f
