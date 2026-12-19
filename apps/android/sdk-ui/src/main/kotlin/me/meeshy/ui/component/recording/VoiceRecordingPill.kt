package me.meeshy.ui.component.recording

import androidx.compose.animation.core.snap
import androidx.compose.animation.core.spring
import me.meeshy.sdk.model.accessibility.RestingWaveform
import me.meeshy.ui.accessibility.LocalReduceMotion
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Stop
import androidx.compose.material.icons.automirrored.filled.Send
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.res.stringResource
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import me.meeshy.sdk.model.media.CaptureLimitLaw
import me.meeshy.sdk.model.waveform.VoiceRecordingSession
import me.meeshy.ui.R
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme

/**
 * The iMessage-style voice-recording pill — the thin, coverage-exempt Compose glue
 * over the pure [VoiceRecordingSession]. It renders the four regions of the iOS
 * `recordingBar` (cancel · live waveform · blinking dot + timer · stop/send) and
 * forwards each control to a session transition supplied by the composer.
 *
 * All state and gating live in the [session]; this composable only paints it. The
 * stop and send controls dim and disable below [VoiceRecordingSession.canSend],
 * exactly like the iOS pill, so an unusably short take can never be sent.
 *
 * Lives in `:sdk-ui` (moved here from `:feature:chat` — no visual/behaviour change —
 * in `feed-composer-voice-capture`) so both the chat composer and the Feed post
 * composer render the exact same pill instead of two drifting copies.
 */
@Composable
public fun VoiceRecordingPill(
    session: VoiceRecordingSession,
    accentColor: Color,
    onCancel: () -> Unit,
    onStop: () -> Unit,
    onSend: () -> Unit,
    modifier: Modifier = Modifier,
    limitSeconds: Double? = null,
) {
    val tokens = MeeshyTheme.tokens
    val canSend = session.canSend
    val remaining = limitSeconds?.let { CaptureLimitLaw.remainingSeconds(session.elapsedSeconds, it) }
    val clockTint = if (remaining != null) tokens.warning else tokens.textPrimary
    val reduceMotion = LocalReduceMotion.current

    Surface(
        color = accentColor.copy(alpha = 0.06f),
        shape = RoundedCornerShape(22.dp),
        modifier = modifier.fillMaxWidth(),
    ) {
        Row(
            modifier = Modifier.padding(horizontal = MeeshySpacing.xs, vertical = 4.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.sm),
        ) {
            IconButton(onClick = onCancel) {
                Box(
                    modifier = Modifier
                        .size(32.dp)
                        .clip(CircleShape)
                        .background(tokens.error.copy(alpha = 0.14f)),
                    contentAlignment = Alignment.Center,
                ) {
                    Icon(
                        imageVector = Icons.Filled.Close,
                        contentDescription = stringResource(R.string.composer_recording_cancel),
                        tint = tokens.error,
                        modifier = Modifier.size(16.dp),
                    )
                }
            }

            RecordingWaveform(
                levels = session.levels,
                accentColor = if (remaining != null) tokens.warning else accentColor,
                reduceMotion = reduceMotion,
                modifier = Modifier
                    .weight(1f)
                    .height(28.dp),
            )

            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(5.dp),
            ) {
                Box(
                    modifier = Modifier
                        .size(6.dp)
                        .clip(CircleShape)
                        .background((if (remaining != null) tokens.warning else tokens.error).copy(alpha = session.recordingDotOpacity(reduceMotion = reduceMotion))),
                )
                Text(
                    text = session.formattedElapsed,
                    color = clockTint,
                    fontFamily = FontFamily.Monospace,
                    fontWeight = FontWeight.SemiBold,
                    fontSize = 13.sp,
                )
                if (remaining != null) {
                    Text(
                        text = stringResource(R.string.capture_limit_remaining, remaining),
                        color = tokens.warning,
                        fontWeight = FontWeight.SemiBold,
                        fontSize = 12.sp,
                        maxLines = 1,
                        modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite },
                    )
                }
            }

            IconButton(onClick = onStop, enabled = canSend) {
                Box(
                    modifier = Modifier
                        .size(32.dp)
                        .clip(CircleShape)
                        .background(accentColor.copy(alpha = if (canSend) 0.12f else 0.05f)),
                    contentAlignment = Alignment.Center,
                ) {
                    Icon(
                        imageVector = Icons.Filled.Stop,
                        contentDescription = stringResource(R.string.composer_recording_stop_and_attach),
                        tint = accentColor.copy(alpha = if (canSend) 1f else 0.4f),
                        modifier = Modifier.size(14.dp),
                    )
                }
            }

            IconButton(onClick = onSend, enabled = canSend) {
                Box(
                    modifier = Modifier
                        .size(32.dp)
                        .clip(CircleShape)
                        .background(accentColor.copy(alpha = if (canSend) 1f else 0.4f)),
                    contentAlignment = Alignment.Center,
                ) {
                    Icon(
                        imageVector = Icons.AutoMirrored.Filled.Send,
                        contentDescription = stringResource(R.string.composer_recording_send),
                        tint = Color.White,
                        modifier = Modifier.size(16.dp),
                    )
                }
            }
        }
    }
}

/**
 * The live waveform strip, one bar per reading in [VoiceRecordingSession.levels] (the
 * real app-side [VoiceRecordingSession.meter] feed, oldest reading first — a fixed
 * [me.meeshy.sdk.model.waveform.WaveformLevelWindow.capacity]-sized list from the very
 * first frame, so the bar count never shifts mid-recording). Each bar height eases
 * toward its new level via [animateFloatAsState] rather than snapping, so a fast
 * meter tick still reads as fluid.
 */
private const val BAR_MIN_HEIGHT_DP = 3f
private const val BAR_MAX_HEIGHT_DP = 25f

@Composable
private fun RecordingWaveform(
    levels: List<Float>,
    accentColor: Color,
    reduceMotion: Boolean,
    modifier: Modifier = Modifier,
) {
    Row(
        modifier = modifier,
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.SpaceBetween,
    ) {
        levels.forEachIndexed { index, level ->
            val animatedLevel by animateFloatAsState(
                targetValue = level,
                animationSpec = if (reduceMotion) snap<Float>() else spring<Float>(),
                label = "waveformBar",
            )
            val barHeight = if (reduceMotion) {
                RestingWaveform.height(index, BAR_MIN_HEIGHT_DP, BAR_MAX_HEIGHT_DP)
            } else {
                BAR_MIN_HEIGHT_DP + (BAR_MAX_HEIGHT_DP - BAR_MIN_HEIGHT_DP) * animatedLevel
            }
            Box(
                modifier = Modifier
                    .width(2.5.dp)
                    .height(barHeight.dp)
                    .clip(RoundedCornerShape(1.25.dp))
                    .background(accentColor.copy(alpha = 0.75f)),
            )
        }
    }
}
