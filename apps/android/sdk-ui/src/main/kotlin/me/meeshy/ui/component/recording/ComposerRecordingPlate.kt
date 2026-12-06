package me.meeshy.ui.component.recording

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Stop
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import me.meeshy.sdk.model.accessibility.RestingWaveform
import me.meeshy.sdk.model.composer.ComposerRecordingWaveLaw
import me.meeshy.sdk.model.media.CaptureLimitLaw
import me.meeshy.sdk.model.waveform.VoiceRecordingSession
import me.meeshy.ui.R
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.component.kit.MeeshyGlassButton
import me.meeshy.ui.component.kit.MeeshyGlassButtonHaptic
import me.meeshy.ui.component.kit.MeeshyGlassButtonKind
import me.meeshy.ui.component.kit.MeeshyGlassButtonSize
import me.meeshy.ui.component.message.meeshyComposerGlass
import me.meeshy.ui.haptics.rememberMeeshyHaptics
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshyRadius
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme

/** Le repère de test de l'onde de la plaque. */
public const val COMPOSER_RECORDING_WAVE_TAG: String = "composer-recording-wave"

/**
 * **Pendant une prise vocale, toute la plaque est l'enregistreur** (iOS `ComposerRecordingPlate`, #21961) : le grand
 * minuteur, l'onde sur toute la largeur, puis les trois issues de 44 dp — annuler, garder (vers les pièces jointes),
 * envoyer. Une prise trop courte ne se garde ni ne s'envoie : le geste vibre et rien ne part.
 */
@Composable
public fun ComposerRecordingPlate(
    session: VoiceRecordingSession,
    accentColor: Color,
    secondaryColor: Color,
    onCancel: () -> Unit,
    onKeep: () -> Unit,
    onSend: () -> Unit,
    modifier: Modifier = Modifier,
    limitSeconds: Double? = null,
) {
    val tokens = MeeshyTheme.tokens
    val haptics = rememberMeeshyHaptics()
    val canSend = session.canSend
    val guarded: (() -> Unit) -> Unit = { action -> if (canSend) { haptics.medium(); action() } else haptics.error() }
    Column(
        modifier = modifier
            .fillMaxWidth()
            .meeshyComposerGlass(RoundedCornerShape(MeeshyRadius.xlPlus), tint = tokens.error.copy(alpha = 0.12f))
            .padding(horizontal = MeeshySpacing.md, vertical = MeeshySpacing.sm),
        verticalArrangement = Arrangement.spacedBy(MeeshySpacing.sm),
    ) {
        RecordingPlateTimer(session = session, limitSeconds = limitSeconds)
        RecordingPlateWave(
            levels = session.levels,
            color = if (MeeshyTheme.isDark) Color.White else accentColor,
            modifier = Modifier
                .fillMaxWidth()
                .height(ComposerRecordingWaveLaw.PLATE_HEIGHT_DP.dp)
                .testTag(COMPOSER_RECORDING_WAVE_TAG),
        )
        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.smPlus),
        ) {
            MeeshyGlassButton(
                icon = Icons.Filled.Close,
                label = stringResource(R.string.composer_recording_cancel),
                kind = MeeshyGlassButtonKind.Destructive,
                size = MeeshyGlassButtonSize.S44,
                onClick = onCancel,
            )
            Spacer(Modifier.weight(1f))
            MeeshyGlassButton(
                icon = Icons.Filled.Stop,
                label = stringResource(R.string.composer_recording_stop_and_attach),
                size = MeeshyGlassButtonSize.S44,
                haptic = MeeshyGlassButtonHaptic.None,
                modifier = Modifier.alpha(if (canSend) 1f else 0.4f),
                onClick = { guarded(onKeep) },
            )
            RecordingPlateSend(
                canSend = canSend,
                accentColor = accentColor,
                secondaryColor = secondaryColor,
                onClick = { guarded(onSend) },
            )
        }
    }
}

/** Le grand minuteur (iOS `ComposerRecordingTimer`, `isProminent`) : point rouge de 10, durée en gras, compte à rebours sous le plafond. */
@Composable
private fun RecordingPlateTimer(session: VoiceRecordingSession, limitSeconds: Double?) {
    val tokens = MeeshyTheme.tokens
    val reduceMotion = LocalReduceMotion.current
    val remaining = limitSeconds?.let { CaptureLimitLaw.remainingSeconds(session.elapsedSeconds, it) }
    Row(
        modifier = Modifier.fillMaxWidth(),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.xs),
    ) {
        Box(
            modifier = Modifier
                .size(10.dp)
                .clip(CircleShape)
                .background(tokens.error.copy(alpha = session.recordingDotOpacity(reduceMotion = reduceMotion))),
        )
        Text(
            text = session.formattedElapsed,
            color = tokens.textPrimary,
            fontFamily = FontFamily.Monospace,
            fontWeight = FontWeight.Bold,
            style = MaterialTheme.typography.titleLarge,
        )
        if (remaining != null) {
            Text(
                text = stringResource(R.string.capture_limit_remaining, remaining),
                color = tokens.warning,
                fontFamily = FontFamily.Monospace,
                fontWeight = FontWeight.SemiBold,
                style = MaterialTheme.typography.labelSmall,
                maxLines = 1,
                modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite },
            )
        }
    }
}

/** L'onde tracée sur UN canevas : chaque relevé du micro retrace toutes les barres d'un seul passage. */
@Composable
private fun RecordingPlateWave(levels: List<Float>, color: Color, modifier: Modifier) {
    val reduceMotion = LocalReduceMotion.current
    val brush = Brush.verticalGradient(listOf(color.copy(alpha = 0.95f), color.copy(alpha = 0.55f)))
    Canvas(modifier = modifier) {
        val barWidth = ComposerRecordingWaveLaw.BAR_WIDTH_DP.dp.toPx()
        val step = barWidth + ComposerRecordingWaveLaw.BAR_SPACING_DP.dp.toPx()
        val count = ComposerRecordingWaveLaw.barCount(size.width / density)
        val originX = (size.width - (count * step - (step - barWidth))) / 2f
        val maxHeightDp = size.height / density
        for (index in 0 until count) {
            val heightDp = if (reduceMotion) {
                RestingWaveform.height(index, ComposerRecordingWaveLaw.FLOOR_HEIGHT_DP, maxHeightDp)
            } else {
                ComposerRecordingWaveLaw.barHeight(ComposerRecordingWaveLaw.level(index, count, levels), maxHeightDp)
            }
            val height = heightDp * density
            drawRoundRect(
                brush = brush,
                topLeft = Offset(originX + index * step, (size.height - height) / 2f),
                size = Size(barWidth, height),
                cornerRadius = CornerRadius(barWidth / 2f, barWidth / 2f),
            )
        }
    }
}

/** L'envoi de la prise (iOS `sendButton` de la plaque) : disque de 44 au dégradé de l'accent, flèche blanche. */
@Composable
private fun RecordingPlateSend(canSend: Boolean, accentColor: Color, secondaryColor: Color, onClick: () -> Unit) {
    val label = stringResource(R.string.composer_recording_send)
    Box(
        modifier = Modifier
            .size(44.dp)
            .alpha(if (canSend) 1f else 0.4f)
            .shadow(if (canSend) 6.dp else 0.dp, CircleShape, ambientColor = accentColor, spotColor = accentColor)
            .clip(CircleShape)
            .background(Brush.linearGradient(listOf(accentColor, secondaryColor)))
            .clickable(role = Role.Button, onClick = onClick)
            .semantics { contentDescription = label },
        contentAlignment = Alignment.Center,
    ) {
        Icon(imageVector = MeeshyIcons.ArrowUp, contentDescription = null, tint = Color.White, modifier = Modifier.size(20.dp))
    }
}
