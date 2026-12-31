package me.meeshy.ui.component.recording

import androidx.compose.animation.ContentTransform
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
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
import me.meeshy.sdk.model.composer.ComposerRecordingWaveLaw
import me.meeshy.sdk.model.composer.ComposerVoiceBandLaw
import me.meeshy.sdk.model.media.CaptureLimitLaw
import me.meeshy.sdk.model.waveform.VoiceRecordingSession
import me.meeshy.ui.R
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.component.message.meeshyComposerGlass
import me.meeshy.ui.haptics.rememberMeeshyHaptics
import me.meeshy.ui.motion.QuietAnimatedContent
import me.meeshy.ui.motion.meeshyContentTransform
import me.meeshy.ui.theme.MeeshyMotion
import me.meeshy.ui.theme.MeeshyMotionRecipe
import me.meeshy.ui.theme.MeeshyMotionToken
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme
import me.meeshy.ui.theme.VoiceSpectrumPalette

/** Le repère de test de la bande d'une prise vocale. */
public const val COMPOSER_VOICE_BAND_TAG: String = "composer-voice-band"

/** Le repère de test du point rouge du maintien. */
internal const val COMPOSER_RECORDING_DOT_TAG: String = "composer-recording-dot"

/**
 * **Le vocal vit dans la bande, et la ligne reste vivante** (iOS `ComposerVoiceBand`, section I de
 * `docs/product/barre-de-saisie-une-ligne/README.md` ; Android #24433). Pendant une prise, la bande au-dessus du champ
 * porte le spectre d'un bord à l'autre, peint du grave à l'aigu comme le talkie, et le compteur posé PAR-DESSUS en son
 * centre (#24717) : un point rouge tant que le doigt tient le micro (I1), un ■ qui arrête et joint l'audio quand la prise
 * est mains libres (I2, I7). Le ■ prend la place du point par un fondu sur le ressort `rise` (iOS `.meeshyMotion(.rise,
 * value: mark)`), le seul signal visuel du passage en mains libres. Sous la durée minimale, le ■ vibre et rien ne se
 * joint (I11) ; sous « Réduire les animations », le spectre est le profil fixe et la marque passe par le fondu court.
 * Sous un plafond, l'anneau du temps qui reste entoure la marque (#26781).
 */
@Composable
public fun ComposerVoiceBand(
    session: VoiceRecordingSession,
    mark: ComposerVoiceBandLaw.Mark,
    onStop: () -> Unit,
    modifier: Modifier = Modifier,
    limitSeconds: Double? = null,
) {
    Box(
        modifier = modifier
            .fillMaxWidth()
            .padding(top = MeeshySpacing.xs)
            .padding(horizontal = MeeshySpacing.md)
            .height(ComposerVoiceBandLaw.HEIGHT_DP.dp)
            .testTag(COMPOSER_VOICE_BAND_TAG),
        contentAlignment = Alignment.Center,
    ) {
        ComposerVoiceSpectrum(levels = session.levels, modifier = Modifier.fillMaxSize())
        ComposerVoiceCounter(session = session, limitSeconds = limitSeconds) {
            val reduce = LocalReduceMotion.current
            QuietAnimatedContent(
                targetState = mark,
                transitionSpec = { meeshyContentTransform(reduce, riseCrossfade()) },
                contentAlignment = Alignment.Center,
                label = "composer-voice-band-mark",
            ) { shown ->
                ComposerCountdownRing(mark = shown, elapsedSeconds = session.elapsedSeconds, limitSeconds = limitSeconds) {
                    when (shown) {
                        ComposerVoiceBandLaw.Mark.DOT -> ComposerRecordingDot(
                            alpha = session.recordingDotOpacity(reduceMotion = reduce),
                        )
                        ComposerVoiceBandLaw.Mark.STOP -> RecordingStopButton(elapsedSeconds = session.elapsedSeconds, onStop = onStop)
                    }
                }
            }
        }
    }
}

/**
 * Le spectre d'une prise, d'un seul tenant (iOS `ComposerVoiceSpectrum`, #24717) : le plus récent au centre, sous le
 * compteur, le plus ancien aux deux bords ; peint du grave à l'aigu de la palette du talkie.
 */
@Composable
internal fun ComposerVoiceSpectrum(levels: List<Float>, modifier: Modifier) {
    val reduceMotion = LocalReduceMotion.current
    ComposerRecordingWave(
        levels = ComposerVoiceBandLaw.spanning(ComposerVoiceBandLaw.levels(levels, reduceMotion)),
        modifier = modifier,
    )
}

/** « ● 0:04 » posé PAR-DESSUS le spectre, sur une pastille de verre qui le garde lisible (iOS `ComposerVoiceCounter`). */
@Composable
internal fun ComposerVoiceCounter(session: VoiceRecordingSession, limitSeconds: Double?, mark: @Composable () -> Unit) {
    Row(
        modifier = Modifier
            .heightIn(min = COUNTER_MIN_HEIGHT)
            .clip(CounterShape)
            .meeshyComposerGlass(CounterShape)
            .padding(horizontal = MeeshySpacing.sm),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.xs),
    ) {
        mark()
        ComposerRecordingTimer(session = session, limitSeconds = limitSeconds, showsDot = false)
    }
}

/** Le point rouge du maintien : relâcher envoie (I1). C'est LUI qui clignote — pas un second point à côté. */
@Composable
internal fun ComposerRecordingDot(alpha: Float = 1f) {
    Box(
        Modifier.size(10.dp).clip(CircleShape).background(MeeshyTheme.tokens.error.copy(alpha = alpha))
            .testTag(COMPOSER_RECORDING_DOT_TAG),
    )
}

/** Le fondu enchaîné sur le ressort `rise` de la table, jamais un littéral. */
private fun riseCrossfade(): ContentTransform {
    val rise = MeeshyMotionRecipe.resolve(MeeshyMotionToken.Rise, reduce = false)
    val spring = MeeshyMotion.springFor<Float>(requireNotNull(rise.response), requireNotNull(rise.damping))
    return fadeIn(spring) togetherWith fadeOut(spring)
}

private val CounterShape = RoundedCornerShape(percent = 50)
private val COUNTER_MIN_HEIGHT = 28.dp

/** ■ : arrête et place le vocal dans les pièces jointes (I7) — un disque rouge de 28 dans une cible de 44. */
@Composable
private fun RecordingStopButton(elapsedSeconds: Double, onStop: () -> Unit) {
    val haptics = rememberMeeshyHaptics()
    val label = stringResource(R.string.composer_recording_stop)
    val hint = stringResource(R.string.composer_recording_stop_and_attach_hint)
    Box(
        modifier = Modifier
            .size(44.dp)
            .clip(CircleShape)
            .clickable(role = Role.Button, onClickLabel = hint) {
                if (ComposerVoiceBandLaw.outlasts(elapsedSeconds)) onStop() else haptics.error()
            }
            .semantics { contentDescription = label },
        contentAlignment = Alignment.Center,
    ) {
        Box(
            modifier = Modifier.size(ComposerVoiceBandLaw.STOP_DIAMETER_DP.dp).clip(CircleShape).background(MeeshyTheme.tokens.error),
            contentAlignment = Alignment.Center,
        ) {
            Box(Modifier.size(10.dp).clip(RoundedCornerShape(2.dp)).background(Color.White))
        }
    }
}

/**
 * Le minuteur d'une prise (iOS `ComposerRecordingTimer`) : point rouge qui clignote, durée en chasse fixe, compte à
 * rebours sous le plafond, annoncé en région vivante. Extrait de l'ancienne plaque (#21961).
 */
@Composable
internal fun ComposerRecordingTimer(session: VoiceRecordingSession, limitSeconds: Double?, showsDot: Boolean = true) {
    val tokens = MeeshyTheme.tokens
    val reduceMotion = LocalReduceMotion.current
    val remaining = limitSeconds?.let { CaptureLimitLaw.remainingSeconds(session.elapsedSeconds, it) }
    val inProgress = stringResource(R.string.composer_recording_in_progress)
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.xs)) {
        if (showsDot) {
            Box(
                modifier = Modifier
                    .size(6.dp)
                    .clip(CircleShape)
                    .background(tokens.error.copy(alpha = session.recordingDotOpacity(reduceMotion = reduceMotion))),
            )
        }
        Column {
            Text(
                text = session.formattedElapsed,
                color = tokens.textPrimary,
                fontFamily = FontFamily.Monospace,
                fontWeight = FontWeight.SemiBold,
                style = MaterialTheme.typography.labelLarge,
                maxLines = 1,
                modifier = Modifier.semantics(mergeDescendants = true) { contentDescription = inProgress },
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
}

/**
 * L'onde tracée sur UN canevas : chaque relevé du micro retrace toutes les barres d'un seul passage, d'un dégradé posé sur
 * toute la largeur — du grave à gauche à l'aigu à droite.
 */
@Composable
internal fun ComposerRecordingWave(levels: List<Float>, modifier: Modifier) {
    Canvas(modifier = modifier) {
        val brush = Brush.horizontalGradient(VoiceSpectrumPalette.lowToHigh, startX = 0f, endX = size.width)
        val barWidth = ComposerRecordingWaveLaw.BAR_WIDTH_DP.dp.toPx()
        val step = barWidth + ComposerRecordingWaveLaw.BAR_SPACING_DP.dp.toPx()
        val count = ComposerRecordingWaveLaw.barCount(size.width / density)
        val originX = (size.width - (count * step - (step - barWidth))) / 2f
        val maxHeightDp = size.height / density
        for (index in 0 until count) {
            val height = ComposerRecordingWaveLaw.barHeight(ComposerRecordingWaveLaw.level(index, count, levels), maxHeightDp) * density
            drawRoundRect(
                brush = brush,
                topLeft = Offset(originX + index * step, (size.height - height) / 2f),
                size = Size(barWidth, height),
                cornerRadius = CornerRadius(barWidth / 2f, barWidth / 2f),
            )
        }
    }
}
