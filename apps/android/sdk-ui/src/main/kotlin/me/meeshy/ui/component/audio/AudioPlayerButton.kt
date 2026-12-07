package me.meeshy.ui.component.audio

import me.meeshy.ui.motion.QuietAnimatedContent
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.size
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import me.meeshy.sdk.model.waveform.AudioRingPercentPlacement
import me.meeshy.sdk.model.waveform.AudioRingHost
import me.meeshy.sdk.model.media.AudioAvailability
import me.meeshy.sdk.model.waveform.AudioByteLabels
import me.meeshy.sdk.model.waveform.AudioProgressRing
import me.meeshy.ui.R
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.accessibility.decorative
import me.meeshy.ui.component.kit.MeeshyGlassButton
import me.meeshy.ui.component.kit.MeeshyGlassButtonSize
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.motion.meeshyContentTransform
import me.meeshy.ui.motion.meeshyPopIn
import me.meeshy.ui.motion.meeshyPopOut
import me.meeshy.ui.theme.boundedScale

/**
 * Bouton rond du lecteur vocal (40 dp, 36 en compact) : verre du kit teinté par l'accent de la conversation, pause/play
 * échangés par le rebond Meeshy, spinner pendant le chargement, flèche si le fichier est à télécharger. L'avancement
 * l'entoure en anneau ([AudioProgressRing]) : il part de midi, et son pourcentage, écrit en petit SOUS l'anneau (iOS
 * `AudioPlayerPlayControl`, #21749), ouvre le plein écran quand [onFullscreen] est fourni. Prêt ou à télécharger, l'anneau
 * dit la lecture ; pendant un téléchargement, seul l'arc de téléchargement occupe le bouton.
 */
@Composable
public fun AudioPlayerButton(
    availability: AudioAvailability,
    isPlaying: Boolean,
    isLoading: Boolean,
    isCompact: Boolean,
    isDark: Boolean,
    accent: Color,
    fileSizeBytes: Long,
    onPlayPause: () -> Unit,
    onDownload: () -> Unit,
    modifier: Modifier = Modifier,
    progressFraction: Double = 0.0,
    isLive: Boolean = false,
    onFullscreen: (() -> Unit)? = null,
) {
    val size = if (isCompact) MeeshyGlassButtonSize.S36 else MeeshyGlassButtonSize.S40
    val reduceMotion = LocalReduceMotion.current
    val label = stringResource(if (isPlaying) R.string.media_pauseAudio else R.string.media_audio_play)
    val glyph = AudioButtonGlyph.of(availability, isPlaying, isLoading)
    Column(
        modifier = modifier,
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(2.dp),
    ) {
        AudioProgressRingFrame(
            fraction = { progressFraction },
            discDiameter = size.diameterDp.dp,
            accent = accent,
            ink = if (isDark) Color.White else Color.Black,
            isLive = isLive,
            showsProgress = AudioProgressRing.showsPlaybackRing(availability),
            onFullscreen = onFullscreen,
            percentPlacement = AudioRingPercentPlacement.of(AudioRingHost.PLAYER),
            labelFraction = { AudioProgressRing.shownFraction(availability, isLive, progressFraction) },
        ) {
            MeeshyGlassButton(
                label = label,
                onClick = { if (availability is AudioAvailability.NeedsDownload) onDownload() else onPlayPause() },
                size = size,
                tint = accent,
                enabled = availability !is AudioAvailability.Downloading,
            ) { glyphSize ->
                QuietAnimatedContent(
                    targetState = glyph,
                    transitionSpec = { meeshyContentTransform(reduceMotion, meeshyPopIn(reduceMotion) togetherWith meeshyPopOut(reduceMotion)) },
                    contentAlignment = Alignment.Center,
                    label = "audioPlayerButtonGlyph",
                ) { shown ->
                    ButtonGlyph(shown, availability, size.diameterDp.dp, glyphSize)
                }
            }
        }
        AudioAvailabilityCaption(availability, fileSizeBytes, isDark)
    }
}

/**
 * La géométrie du bouton cerclé dans la rangée du lecteur : le centre du disque, mesuré depuis le haut de la commande.
 * Le pourcentage écrit dessous allonge la rangée vers le bas seulement ; le disque reste centré sur l'onde (iOS
 * `AudioPlayerPlayControl.alignmentGuide`).
 */
internal object AudioPlayerButtonGeometry {
    fun discCenterDp(isCompact: Boolean): Float {
        val size = if (isCompact) MeeshyGlassButtonSize.S36 else MeeshyGlassButtonSize.S40
        return AudioProgressRing.diameterDp(size.diameterDp) / 2f
    }
}

private enum class AudioButtonGlyph {
    Play,
    Pause,
    Loading,
    Download,
    Downloading,
    ;

    companion object {
        fun of(availability: AudioAvailability, isPlaying: Boolean, isLoading: Boolean): AudioButtonGlyph = when (availability) {
            AudioAvailability.Ready -> if (isLoading) Loading else if (isPlaying) Pause else Play
            AudioAvailability.NeedsDownload -> Download
            is AudioAvailability.Downloading -> Downloading
        }
    }
}

@Composable
private fun ButtonGlyph(glyph: AudioButtonGlyph, availability: AudioAvailability, size: Dp, iconSize: Dp) {
    when (glyph) {
        AudioButtonGlyph.Loading -> Spinner()
        AudioButtonGlyph.Play ->
            Icon(MeeshyIcons.Play, null, modifier = Modifier.size(iconSize).offset(x = 1.dp).decorative())
        AudioButtonGlyph.Pause -> Icon(MeeshyIcons.Pause, null, modifier = Modifier.size(iconSize).decorative())
        AudioButtonGlyph.Download -> Icon(MeeshyIcons.Download, null, modifier = Modifier.size(iconSize).decorative())
        AudioButtonGlyph.Downloading -> {
            val progress = (availability as? AudioAvailability.Downloading)?.progress ?: 0.0
            if (progress > 0) {
                val ink = LocalContentColor.current
                Canvas(Modifier.size(size * 0.5f).decorative()) {
                    drawArc(
                        color = ink,
                        startAngle = AudioProgressRing.START_DEGREES,
                        sweepAngle = AudioProgressRing.sweepDegrees(progress),
                        useCenter = false,
                        topLeft = Offset.Zero,
                        size = Size(this.size.width, this.size.height),
                        style = Stroke(width = 2.dp.toPx(), cap = StrokeCap.Round),
                    )
                }
            } else Spinner()
        }
    }
}

@Composable
private fun Spinner() {
    CircularProgressIndicator(
        modifier = Modifier.size(14.dp).decorative(),
        color = LocalContentColor.current,
        strokeWidth = 2.dp,
    )
}

/** Taille « à télécharger » ou octets « téléchargés / total » sous le bouton, en monospace micro. */
@Composable
internal fun AudioAvailabilityCaption(availability: AudioAvailability, fileSizeBytes: Long, isDark: Boolean) {
    val text = when (availability) {
        AudioAvailability.Ready -> ""
        AudioAvailability.NeedsDownload -> AudioByteLabels.needsDownload(fileSizeBytes)
        is AudioAvailability.Downloading ->
            AudioByteLabels.downloading(availability.downloadedBytes, availability.totalBytes, fileSizeBytes)
    }
    if (text.isEmpty()) return
    Text(
        text = text,
        maxLines = 1,
        fontFamily = FontFamily.Monospace,
        fontWeight = FontWeight.SemiBold,
        fontSize = 9.sp.boundedScale(),
        color = if (isDark) Color.White.copy(alpha = 0.65f) else Color.Black.copy(alpha = 0.55f),
    )
}
