package me.meeshy.ui.component.audio

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import me.meeshy.sdk.model.AudioPlayerChrome
import me.meeshy.sdk.model.AudioPlayerChromePlan
import me.meeshy.sdk.model.media.AudioAvailability
import me.meeshy.sdk.model.media.AudioPresentation
import me.meeshy.sdk.model.media.AudioFileCapsule
import me.meeshy.sdk.model.media.AudioTalkieClocks
import me.meeshy.sdk.model.media.AudioTrackShape
import me.meeshy.sdk.model.media.MediaPlayerContext
import me.meeshy.sdk.model.media.PlaybackSpeed
import me.meeshy.sdk.model.playback.AudioLanguageStripLaw
import me.meeshy.sdk.model.waveform.AudioCounterPlacement
import me.meeshy.sdk.model.waveform.AudioProgressDisplay
import me.meeshy.sdk.model.waveform.AudioProgressRing
import me.meeshy.sdk.model.waveform.AudioWaveformCounter
import me.meeshy.sdk.talkie.TalkieLevelReading
import me.meeshy.ui.R
import me.meeshy.ui.component.kit.MeeshyGlassButton
import me.meeshy.ui.component.kit.MeeshyGlassButtonKind
import me.meeshy.ui.component.kit.MeeshyGlassButtonSize
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme
import me.meeshy.ui.theme.boundedScale

/**
 * État hissé du lecteur vocal — des valeurs, jamais un flux : l'appelant (la bulle, le composeur,
 * la story) résout le moteur, la persistance de consommation, le Prisme de la piste et la
 * disponibilité, puis remet ce portrait. Miroir de ce que `AudioPlayerView` d'iOS lit sur son moteur.
 */
@Immutable
public data class AudioPlayerState(
    val isPlaying: Boolean = false,
    val isLoading: Boolean = false,
    val liveFraction: Double = 0.0,
    val liveElapsedSeconds: Double = 0.0,
    /** Fraction consommée persistée, montrée au repos. */
    val restingFraction: Double = 0.0,
    val resumePositionSeconds: Double? = null,
    val durationSeconds: Double = 0.0,
    val speed: PlaybackSpeed = PlaybackSpeed.DEFAULT,
    val availability: AudioAvailability = AudioAvailability.Ready,
    val fileSizeBytes: Long = 0L,
    val samples: List<Float> = emptyList(),
    val hasError: Boolean = false,
    /** Ce que l'audio est (#21179) : il fixe la forme de la piste ([AudioTrackShape], #21701). */
    val presentation: AudioPresentation = AudioPresentation.VOICE,
    /** Le nom d'un fichier audio, porté dans sa capsule ; ignoré pour toute autre nature. */
    val title: String? = null,
) {
    val display: AudioProgressDisplay
        get() = AudioProgressDisplay.of(liveFraction, liveElapsedSeconds, restingFraction, resumePositionSeconds, durationSeconds)
}

/** Callbacks du lecteur, regroupés pour ne pas multiplier les paramètres. */
public class AudioPlayerActions(
    public val onPlayPause: () -> Unit,
    public val onSeek: (Double) -> Unit,
    public val onCycleSpeed: () -> Unit,
    public val onDownload: () -> Unit = {},
    public val onRetry: () -> Unit = {},
    public val onFullscreen: (() -> Unit)? = null,
    public val onEdit: (() -> Unit)? = null,
    public val onDelete: (() -> Unit)? = null,
    public val onScrubbingChange: (Boolean) -> Unit = {},
)

/**
 * Lecteur vocal : bouton rond cerclé de son avancement (pourcentage écrit sous l'anneau, qui ouvre le plein écran), onde
 * scrubbable portant en son centre un compteur unique — la durée au repos, qui décompte en lecture —, puce vitesse, états de disponibilité. [chrome] suit [AudioPlayerChromePlan] ; [context] fixe l'échelle et le rayon.
 * L'accent est celui de la conversation, passé en paramètre.
 */
@Composable
public fun AudioPlayerView(
    state: AudioPlayerState,
    context: MediaPlayerContext,
    accent: Color,
    actions: AudioPlayerActions,
    modifier: Modifier = Modifier,
    chrome: AudioPlayerChrome = AudioPlayerChrome.Card,
    topSlot: (@Composable () -> Unit)? = null,
    bottomSlot: (@Composable () -> Unit)? = null,
    /**
     * Le bandeau de langues (Original + pistes traduites). Il ne se montre que si la posture le permet, hors contexte
     * compact (la bulle, dont le pied porte déjà les drapeaux) et avec au moins une piste traduite ([AudioLanguageStripLaw]).
     */
    languageStrip: AudioLanguageStripSpec? = null,
    /**
     * Le niveau du son que le lecteur émet, lu à chaque image : non nul pendant qu'un message talkie joue, son spectre le
     * suit en direct (#21856).
     */
    liveLevel: TalkieLevelReading? = null,
) {
    val plan = remember(chrome) { AudioPlayerChromePlan.plan(chrome) }
    val framed = plan.showsCardBackground && context.drawsOwnFrame
    val isDark = MeeshyTheme.isDark || context.isImmersive
    val compact = context.isCompact
    val shape = RoundedCornerShape(context.cornerRadiusDp.dp)
    val card = if (framed) {
        Modifier
            .background(if (isDark) Color.White.copy(alpha = 0.05f) else Color.Black.copy(alpha = 0.03f), shape)
            .border(BorderStroke(0.5.dp, if (isDark) Color.White.copy(alpha = 0.08f) else Color.Black.copy(alpha = 0.05f)), shape)
    } else Modifier
    Column(modifier.then(card)) {
        topSlot?.invoke()
        if (state.presentation.hasHeader) AudioKindHeader(state.presentation, state.title, compact, isDark, accent, framed)
        val discRowHeight = (AudioPlayerButtonGeometry.discCenterDp(compact) * 2f).dp
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(
                    start = if (framed) (if (compact) 10.dp else 14.dp) else 0.dp,
                    end = if (framed) (if (compact) 10.dp else 14.dp) else 0.dp,
                    top = if (framed) (if (compact) 8.dp else 12.dp) else 6.dp,
                    bottom = when {
                        framed -> AudioProgressRing.rowPaddingUnderPercentDp(if (compact) 8f else 12f).dp
                        bottomSlot != null -> 0.dp
                        else -> AudioProgressRing.rowPaddingUnderPercentDp(6f).dp
                    },
                ),
            verticalAlignment = Alignment.Top,
            horizontalArrangement = Arrangement.spacedBy(if (compact) 8.dp else 10.dp),
        ) {
            AudioPlayerButton(
                availability = state.availability,
                isPlaying = state.isPlaying,
                isLoading = state.isLoading,
                isCompact = compact,
                isDark = isDark,
                accent = accent,
                fileSizeBytes = state.fileSizeBytes,
                onPlayPause = actions.onPlayPause,
                onDownload = actions.onDownload,
                progressFraction = state.display.fraction,
                isLive = state.display.isLive,
                onFullscreen = actions.onFullscreen,
            )
            DiscCentered(discRowHeight, Modifier.weight(1f)) {
                PlayerBody(state, compact, isDark, accent, actions, Modifier.fillMaxWidth(), liveLevel)
            }
            if (plan.showsRightChips && state.presentation.showsSpeed) {
                DiscCentered(discRowHeight) {
                    AudioPlayerChipsColumn(
                        speed = state.speed,
                        isCompact = compact,
                        isDark = isDark,
                        accent = accent,
                        onCycleSpeed = actions.onCycleSpeed,
                    )
                }
            }
            if (context.isEditable) DiscCentered(discRowHeight) { ComposerActions(actions) }
        }
        bottomSlot?.invoke()
        if (languageStrip != null && AudioLanguageStripLaw.isShown(chrome, context, translatedCount = languageStrip.pills.size - 1)) {
            AudioLanguageStrip(
                pills = languageStrip.pills,
                accent = accent,
                isDark = isDark,
                onSelect = languageStrip.onSelect,
                modifier = Modifier.padding(top = MeeshySpacing.xsPlus),
            )
        }
    }
}

@Composable
private fun PlayerBody(
    state: AudioPlayerState,
    compact: Boolean,
    isDark: Boolean,
    accent: Color,
    actions: AudioPlayerActions,
    modifier: Modifier,
    liveLevel: TalkieLevelReading?,
) {
    val display = state.display
    val shape = AudioTrackShape.of(state.presentation)
    Column(modifier, verticalArrangement = Arrangement.spacedBy(if (compact) 3.dp else 4.dp)) {
        Box(contentAlignment = Alignment.Center) {
            AudioPlayerWaveform(
                samples = state.samples,
                display = display,
                isCompact = compact,
                isDark = isDark,
                accent = accent,
                enabled = state.availability == AudioAvailability.Ready,
                onSeek = actions.onSeek,
                onScrubbingChange = actions.onScrubbingChange,
                shape = shape,
                liveLevel = liveLevel?.takeIf { shape == AudioTrackShape.SPECTRUM && state.isPlaying },
            )
            when (shape) {
                AudioTrackShape.CAPSULE -> CapsuleOverlay(state, compact, isDark)
                AudioTrackShape.WAVE -> TrackCounter(state, compact, isDark)
                AudioTrackShape.SPECTRUM -> TalkieClocks(state, compact, isDark)
            }
        }
        if (state.hasError) AudioPlayerErrorRow(actions.onRetry)
    }
}

/**
 * Les horloges de la note talkie (#21856) : le décompte du temps restant au bord de départ, une fois la lecture partie
 * seulement (#21934), la durée totale au bout ; le centre reste au spectre, dont la barre centrale est l'instant.
 */
@Composable
private fun androidx.compose.foundation.layout.BoxScope.TalkieClocks(state: AudioPlayerState, compact: Boolean, isDark: Boolean) {
    val clocks = AudioTalkieClocks.of(state.durationSeconds, state.display.elapsedSeconds) ?: return
    val ink = if (isDark) Color.White else Color.Black
    val outline = if (isDark) Color.Black else Color.White
    val fontSize = AudioCounterPlacement.fontSp(compact).sp.boundedScale()
    clocks.remaining?.let { AudioOutlinedText(it, ink, outline, fontSize, Modifier.align(Alignment.CenterStart)) }
    AudioOutlinedText(clocks.total, ink, outline, fontSize, Modifier.align(Alignment.CenterEnd))
}

/**
 * Une colonne de la rangée centrée sur le DISQUE du bouton (iOS `AudioPlayerPlayControl.alignmentGuide`) : le pourcentage
 * écrit sous l'anneau allonge la rangée vers le bas seulement, l'onde et les puces restent face au disque.
 */
@Composable
private fun DiscCentered(discHeight: androidx.compose.ui.unit.Dp, modifier: Modifier = Modifier, content: @Composable () -> Unit) {
    Box(modifier.heightIn(min = discHeight), contentAlignment = Alignment.CenterStart) { content() }
}

/**
 * Le compteur UNIQUE de la piste (iOS `AudioWaveformCounter`, [AudioWaveformCounter]) : la durée au repos, qui décompte
 * en lecture ; jamais le temps lu. L'onde le porte en son centre ; le spectre du talkie a ses deux horloges ([TalkieClocks]).
 */
@Composable
private fun androidx.compose.foundation.layout.BoxScope.TrackCounter(
    state: AudioPlayerState,
    compact: Boolean,
    isDark: Boolean,
) {
    val display = state.display
    val text = AudioWaveformCounter.label(state.durationSeconds, display.elapsedSeconds, display.fraction) ?: return
    AudioOutlinedText(
        text = text,
        ink = if (isDark) Color.White else Color.Black,
        outline = if (isDark) Color.Black else Color.White,
        fontSize = AudioCounterPlacement.fontSp(compact).sp.boundedScale(),
    )
}

/** Dans la capsule d'un fichier : l'horodateur qui décompte le temps restant, au bout ; le nom vit dans l'en-tête (#21856). */
@Composable
private fun androidx.compose.foundation.layout.BoxScope.CapsuleOverlay(
    state: AudioPlayerState,
    compact: Boolean,
    isDark: Boolean,
) {
    val ink = if (isDark) Color.White else Color.Black
    Row(
        modifier = Modifier
            .matchParentSize()
            .padding(horizontal = (AudioFileCapsule.cornerRadiusDp(compact) / 2f).dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.End,
    ) {
        Text(
            text = AudioFileCapsule.clockLabel(state.durationSeconds, state.display.elapsedSeconds).orEmpty(),
            fontFamily = FontFamily.Monospace,
            fontWeight = FontWeight.SemiBold,
            fontSize = AudioFileCapsule.CLOCK_FONT_SP.sp.boundedScale(),
            color = ink.copy(alpha = 0.75f),
            maxLines = 1,
            modifier = Modifier.testTag(AUDIO_FILE_CAPSULE_CLOCK_TAG),
        )
    }
}

internal const val AUDIO_KIND_HEADER_TITLE_TAG = "audio_kind_header_title"
internal const val AUDIO_KIND_HEADER_DETAIL_TAG = "audio_kind_header_detail"
internal const val AUDIO_FILE_CAPSULE_CLOCK_TAG = "audio_file_capsule_clock"

@Composable
private fun AudioKindHeader(
    presentation: AudioPresentation,
    fileName: String?,
    compact: Boolean,
    isDark: Boolean,
    accent: Color,
    inCard: Boolean,
) {
    val label = stringResource(
        when (presentation) {
            AudioPresentation.FILE -> R.string.audio_player_kind_file
            AudioPresentation.TALKIE -> R.string.audio_player_kind_talkie
            AudioPresentation.VOICEMAIL, AudioPresentation.VOICE -> R.string.audio_player_kind_voicemail
        },
    )
    val icon = when (presentation) {
        AudioPresentation.FILE -> MeeshyIcons.MusicNote
        AudioPresentation.TALKIE -> MeeshyIcons.AntennaCell
        AudioPresentation.VOICEMAIL, AudioPresentation.VOICE -> MeeshyIcons.Voicemail
    }
    val ink = if (isDark) Color.White else Color.Black
    val side = if (!inCard) 0.dp else if (compact) 10.dp else 14.dp
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .padding(start = side, end = side, top = if (inCard) 8.dp else 4.dp)
            .semantics(mergeDescendants = true) { heading() },
        verticalArrangement = Arrangement.spacedBy(2.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
            Icon(imageVector = icon, contentDescription = null, tint = accent, modifier = Modifier.size(if (compact) 12.dp else 14.dp))
            Text(
                text = label,
                fontWeight = FontWeight.SemiBold,
                fontSize = (if (compact) 11 else 12).sp.boundedScale(),
                color = ink.copy(alpha = if (isDark) 0.7f else 0.6f),
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.testTag(AUDIO_KIND_HEADER_TITLE_TAG),
            )
            fileName?.takeIf { presentation == AudioPresentation.FILE && it.isNotBlank() }?.let { name ->
                Text(
                    text = name,
                    fontSize = (if (compact) 11 else 12).sp.boundedScale(),
                    color = ink.copy(alpha = 0.9f),
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.weight(1f, fill = false).testTag(AUDIO_KIND_HEADER_DETAIL_TAG),
                )
            }
        }
    }
}

@Composable
private fun ComposerActions(actions: AudioPlayerActions) {
    Row(horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.md), verticalAlignment = Alignment.CenterVertically) {
        actions.onEdit?.let { edit ->
            MeeshyGlassButton(
                icon = MeeshyIcons.Edit,
                label = stringResource(R.string.audio_player_edit),
                onClick = edit,
                size = MeeshyGlassButtonSize.S36,
            )
        }
        actions.onDelete?.let { delete ->
            MeeshyGlassButton(
                icon = MeeshyIcons.CloseCircleFilled,
                label = stringResource(R.string.audio_player_delete),
                onClick = delete,
                size = MeeshyGlassButtonSize.S36,
                kind = MeeshyGlassButtonKind.Destructive,
            )
        }
    }
}
