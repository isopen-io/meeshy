package me.meeshy.app.chat.export

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.material3.Icon
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import java.text.NumberFormat
import java.util.Locale
import me.meeshy.feature.chat.R
import me.meeshy.sdk.model.imagine.CardClipHandle
import me.meeshy.sdk.model.imagine.CardClipOutput
import me.meeshy.sdk.model.imagine.ImagerClipLaw
import me.meeshy.sdk.model.imagine.ImagerFacet
import me.meeshy.sdk.model.media.formatMediaDuration
import me.meeshy.ui.component.kit.MeeshyChip
import me.meeshy.ui.component.kit.MeeshyGlassButton
import me.meeshy.ui.component.kit.MeeshyTrimTrack
import me.meeshy.ui.component.kit.MeeshyTrimTrackNames
import me.meeshy.ui.component.kit.MeeshyTrimTrackPrecision
import me.meeshy.ui.component.kit.MeeshyTrimTrackTimeStyle
import me.meeshy.ui.component.media.rememberMediaKindStrings
import me.meeshy.ui.icons.MeeshyIcons

/** Le lecteur du son, sa transcription, son minuteur ; la police de la transcription quand elle se lit. */
@Composable
internal fun SoundOptions(state: CardExportState, card: ImagerCard, label: String) {
    val format = state.format
    val spoken = card.subject.sound?.transcript != null
    val shown = format.transcriptTypeface ?: format.template.typeface
    ImagerStrip(
        oneOf(label, CardSoundStyle.entries, format.soundStyle, { CardLabels.soundStyle(it) }) { state.format = format.copy(soundStyle = it) },
        toggles(state, format.soundToggles(spoken), label),
        oneOf(
            stringResource(R.string.imager_sound_font), if (spoken && format.showsTranscript) CardTypefaceId.entries else emptyList(), shown,
            { CardLabels.typeface(it) },
        ) { state.format = format.copy(transcriptTypeface = it) },
    )
}

/** L'EXTRAIT — écouter, deux poignées sur la bande du média entier, puis « Tout » et les durées. */
@Composable
internal fun ClipOptions(state: CardExportState, card: ImagerCard, preview: CardPreviewPlayer) {
    val moving = state.movingOf(card)
    val excerpt = moving.excerpt ?: return
    val playable = moving.playable ?: return
    val total = state.motion.files[playable.url]?.seconds
    ImagerStrip(
        buildList<@Composable () -> Unit> {
            add {
                MeeshyGlassButton(
                    label = stringResource(if (preview.isPlaying) R.string.chat_media_pause else R.string.chat_media_play),
                    onClick = { preview.toggle(moving) },
                    enabled = total != null,
                ) { size -> Icon(if (preview.isPlaying) MeeshyIcons.Pause else MeeshyIcons.Play, contentDescription = null, modifier = Modifier.size(size)) }
            }
            if (total != null && total > ImagerClipLaw.MIN_SECONDS) add { ClipTrack(state, moving, excerpt, total, preview) }
            if (excerpt.lengths.size > 1) add {
                ImagerChips(
                    ChipGroup(CardLabels.facet(ImagerFacet.CLIP), excerpt.lengths.map { MeeshyChip(it, CardLabels.clipLength(it)) }, setOfNotNull(excerpt.length)) {
                        state.motion.choose(moving, excerpt.chosen(it))
                    },
                )
            }
        },
    )
}

@Composable
private fun ClipTrack(state: CardExportState, moving: CardMoving, excerpt: CardExcerpt, total: Double, preview: CardPreviewPlayer) {
    val name = CardLabels.facet(ImagerFacet.CLIP)
    val names = MeeshyTrimTrackNames(
        track = name, start = stringResource(R.string.imager_clip_start), end = stringResource(R.string.imager_clip_end), playhead = name, precisionHint = "",
    )
    val spoken = rememberMediaKindStrings()
    val precise = remember { NumberFormat.getNumberInstance(Locale.getDefault()).apply { maximumFractionDigits = 1; minimumFractionDigits = 1 } }
    val window = excerpt.window
    MeeshyTrimTrack(
        names = names,
        range = window.start..window.end,
        onRangeChange = { next ->
            val handle = if (next.start != window.start) CardClipHandle.START else CardClipHandle.END
            excerpt.trimmed(handle, if (handle == CardClipHandle.START) next.start else next.endInclusive)?.let { state.motion.choose(moving, it) }
        },
        duration = total,
        minimumSpan = ImagerClipLaw.MIN_SECONDS,
        timeText = { seconds, style ->
            when (style) {
                MeeshyTrimTrackTimeStyle.Clock -> formatMediaDuration(seconds).orEmpty()
                MeeshyTrimTrackTimeStyle.Precise -> precise.format(seconds)
                MeeshyTrimTrackTimeStyle.Spoken -> spoken.spokenDuration(seconds).orEmpty()
            }
        },
        modifier = Modifier.width(TRACK_WIDTH),
        maximumSpan = ImagerClipLaw.GIF_SECONDS.takeIf { excerpt.output == CardClipOutput.GIF },
        playhead = if (preview.isPlaying) ({ preview.playhead }) else null,
        precision = MeeshyTrimTrackPrecision.None,
    ) { TrackBed(state, moving) }
}

/** Ce que la bande montre du média entier : l'onde d'un son, l'image d'une vidéo. */
@Composable
private fun TrackBed(state: CardExportState, moving: CardMoving) {
    val playable = moving.playable ?: return
    if (playable.isVideo) {
        val picture = state.painted[playable.id]
        val image = remember(picture) { picture?.asImageBitmap() } ?: return
        Image(image, contentDescription = null, contentScale = ContentScale.Crop, modifier = Modifier.fillMaxSize())
        return
    }
    val levels = state.motion.levels[playable.url].orEmpty()
    Canvas(Modifier.fillMaxSize()) {
        val count = minOf(levels.size, (size.width / BAR_STEP.toPx()).toInt())
        repeat(count) { index ->
            val height = maxOf(BAR.toPx(), (levels[index * levels.size / count] * size.height * 0.8).toFloat())
            drawRoundRect(
                Color.White, Offset(index * size.width / count, (size.height - height) / 2), Size(BAR.toPx(), height), CornerRadius(BAR.toPx() / 2),
            )
        }
    }
}

private val TRACK_WIDTH = 232.dp
private val BAR = 2.dp
private val BAR_STEP = 4.dp
