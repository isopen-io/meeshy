package me.meeshy.feature.kit

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableDoubleStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.roundToInt
import kotlin.math.sin
import me.meeshy.ui.component.kit.LocalMeeshyGlassTone
import me.meeshy.ui.component.kit.MeeshyGlassTone
import me.meeshy.ui.component.kit.MeeshyKitCatalogBackdrop
import me.meeshy.ui.component.kit.MeeshyKitCatalogEntry
import me.meeshy.ui.component.kit.MeeshyKitCatalogState
import me.meeshy.ui.component.kit.MeeshyTimelineFrise
import me.meeshy.ui.component.kit.MeeshyTimelineFriseDrag
import me.meeshy.ui.component.kit.MeeshyTimelineFriseFrozen
import me.meeshy.ui.component.kit.MeeshyTimelineFriseHold
import me.meeshy.ui.component.kit.MeeshyTimelineFriseKey
import me.meeshy.ui.component.kit.MeeshyTimelineFriseNames
import me.meeshy.ui.component.kit.MeeshyTimelineFrisePart
import me.meeshy.ui.component.kit.MeeshyTimelineFriseTimeStyle
import me.meeshy.ui.component.kit.MeeshyTimelineFriseTrack
import me.meeshy.ui.component.kit.MeeshyTimelineFriseTrackHeight
import me.meeshy.ui.component.kit.MeeshyTimelineFriseViewport
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshyFontSize
import me.meeshy.ui.theme.MeeshyMediaChromeColors
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshySpacing

private const val STATE_REST = "repos"
private const val STATE_SNAPPED = "aimante"
private const val STATE_CHOSEN = "choisie"
private const val STATE_ZOOMED = "zoomee"
private const val STATE_LOCKED = "verrouillee"
private const val STATE_EMPTY = "vide"
private const val STATE_READ_ONLY = "lecture-seule"
private const val STATE_NO_HEAD = "sans-tete"
private const val STATE_DISABLED = "desactivee"
private const val STATE_THEME = "theme"

private val SAMPLE_WIDTH = 372.dp
private const val SAMPLE_DURATION = 15.0
private const val SAMPLE_HEAD = SAMPLE_DURATION * 0.3

/** Les états de K22, ceux d'iOS : le repos (I3), l'aimantée (S8), la choisie (S9), la zoomée, la verrouillée, la vide, la lecture seule, sans tête, la désactivée, le thème. */
internal val entryK22: MeeshyKitCatalogEntry = MeeshyKitCatalogEntry(
    key = "K22",
    name = "MeeshyTimelineFrise",
    states = listOf(
        MeeshyKitCatalogState(id = STATE_REST, boardView = "I3", backdrop = MeeshyKitCatalogBackdrop.Dark),
        MeeshyKitCatalogState(id = STATE_SNAPPED, boardView = "S8", backdrop = MeeshyKitCatalogBackdrop.Dark),
        MeeshyKitCatalogState(id = STATE_CHOSEN, boardView = "S9", backdrop = MeeshyKitCatalogBackdrop.Dark, isTouchable = true),
        MeeshyKitCatalogState(id = STATE_ZOOMED, backdrop = MeeshyKitCatalogBackdrop.Dark),
        MeeshyKitCatalogState(id = STATE_LOCKED, backdrop = MeeshyKitCatalogBackdrop.Dark),
        MeeshyKitCatalogState(id = STATE_EMPTY, backdrop = MeeshyKitCatalogBackdrop.Dark),
        MeeshyKitCatalogState(id = STATE_READ_ONLY, backdrop = MeeshyKitCatalogBackdrop.Dark),
        MeeshyKitCatalogState(id = STATE_NO_HEAD, backdrop = MeeshyKitCatalogBackdrop.Dark),
        MeeshyKitCatalogState(id = STATE_DISABLED, backdrop = MeeshyKitCatalogBackdrop.Dark),
        MeeshyKitCatalogState(id = STATE_THEME, backdrop = MeeshyKitCatalogBackdrop.Light),
    ),
)

/** Les noms de l'échantillon : des identifiants de développement, pas des textes publiés (fiche K00 §1). */
private object FriseSampleNames {
    val NAMES = MeeshyTimelineFriseNames(
        frise = "Plan temps",
        playhead = "Tête de lecture",
        earlier = "Plus tôt",
        later = "Plus tard",
        entryEarlier = "Entrer plus tôt",
        entryLater = "Entrer plus tard",
        exitEarlier = "Sortir plus tôt",
        exitLater = "Sortir plus tard",
        start = "Début",
        end = "Fin",
        zoomIn = "Zoomer",
        zoomOut = "Dézoomer",
        zoomHint = "Pincer pour zoomer",
    )
    const val BACKGROUND = "Fond"
    const val TEXT = "Texte"
    const val STICKER = "Sticker"
    const val SOUND = "Son"
    const val LOCKED = "verrouillée"
    const val KEYFRAMES = "3 images clés"
    const val TEXT_SAMPLE = "Bonjour"
    const val STICKER_SAMPLE = "🔥"
    const val CLOCK = "0:04 / 0:15"
    const val EMPTY = "Posez un texte ou un sticker : chaque objet devient une piste."
}

/**
 * L'échantillon d'un état : la vraie frise, vivante (choisir, glisser, tirer, pincer), figée « tenue » pour les tuiles aimantée
 * et pressée, « zoomée » pour la sienne. Aucune image n'est embarquée : le Fond, le Son, le Texte et le Sticker sont dessinés
 * aux teintes du design system.
 */
@Composable
internal fun ContentK22(state: MeeshyKitCatalogState, isPressed: Boolean) {
    var tracks by remember(state.id) { mutableStateOf(if (state.id == STATE_EMPTY) emptyList() else SAMPLE_TRACKS) }
    var selectedId by remember(state.id) { mutableStateOf(selection(state.id)) }
    val head = remember(state.id) { mutableDoubleStateOf(SAMPLE_HEAD) }
    val tone = if (state.id == STATE_THEME) MeeshyGlassTone.Theme else MeeshyGlassTone.Deep
    CompositionLocalProvider(LocalMeeshyGlassTone provides tone) {
        MeeshyTimelineFrise(
            names = FriseSampleNames.NAMES,
            tracks = tracks,
            duration = SAMPLE_DURATION,
            minimumSpan = 0.3,
            timeText = ::sampleText,
            onSelect = { id, time ->
                selectedId = id
                if (time != null) head.doubleValue = time
            },
            modifier = Modifier.width(SAMPLE_WIDTH),
            selectedId = selectedId,
            playhead = if (state.id == STATE_NO_HEAD) null else ({ head.doubleValue }),
            onSeek = { head.doubleValue = it },
            onWindowCommit = if (state.id == STATE_READ_ONLY) null else { id, range, part -> tracks = commit(tracks, id, range, part) },
            onKeyframe = { _, _ -> },
            enabled = state.id != STATE_DISABLED,
            frozen = frozen(state.id, isPressed),
            transport = if (state.id == STATE_REST) ({ Clock() }) else null,
            empty = { EmptyNote() },
        ) { track -> BarContent(track) }
    }
}

@Composable
private fun Clock() {
    Text(
        text = FriseSampleNames.CLOCK,
        color = MeeshyMediaChromeColors.OnMedia,
        style = TextStyle(fontSize = MeeshyFontSize.small, fontWeight = FontWeight.Bold, fontFeatureSettings = "tnum"),
    )
}

@Composable
private fun EmptyNote() {
    Text(
        text = FriseSampleNames.EMPTY,
        modifier = Modifier.padding(vertical = MeeshySpacing.xs),
        color = MeeshyMediaChromeColors.OnMediaSecondary,
        style = TextStyle(fontSize = MeeshyFontSize.small),
    )
}

// region Le contenu de l'hôte

@Composable
private fun BarContent(track: MeeshyTimelineFriseTrack) {
    when (track.id) {
        "fond" -> Row(Modifier.fillMaxSize()) {
            repeat(TILE_COUNT) { index ->
                val first = if (index % 2 == 0) MeeshyPalette.Indigo500 else MeeshyPalette.Indigo700
                Box(Modifier.weight(1f).fillMaxHeight().background(Brush.linearGradient(listOf(first, MeeshyPalette.Indigo300))))
            }
        }
        "son" -> Wave()
        "sticker" -> Caption(FriseSampleNames.STICKER_SAMPLE, MeeshyPalette.Amber500)
        else -> Caption(FriseSampleNames.TEXT_SAMPLE, MeeshyPalette.Indigo500)
    }
}

@Composable
private fun Wave() {
    Row(
        Modifier.fillMaxSize().background(MeeshyPalette.Success.copy(alpha = 0.6f)),
        horizontalArrangement = Arrangement.spacedBy(1.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        WAVE_SAMPLES.forEach { sample ->
            Box(
                Modifier
                    .weight(1f)
                    .fillMaxHeight(0.8f * sample)
                    .background(MeeshyMediaChromeColors.OnMedia.copy(alpha = 0.7f), CircleShape),
            )
        }
    }
}

@Composable
private fun Caption(text: String, tint: Color) {
    Box(Modifier.fillMaxSize().background(tint.copy(alpha = 0.85f)).padding(horizontal = MeeshySpacing.sm), contentAlignment = Alignment.CenterStart) {
        Text(
            text = text,
            color = MeeshyMediaChromeColors.OnMedia,
            maxLines = 1,
            style = TextStyle(fontSize = MeeshyFontSize.small, fontWeight = FontWeight.SemiBold),
        )
    }
}

// endregion

// region Données

private const val TILE_COUNT = 8

private val WAVE_SAMPLES: List<Float> = (0 until 48).map { index -> (0.25 + 0.7 * abs(sin(index * 0.7) * cos(index * 0.23))).toFloat() }

private val SAMPLE_TRACKS: List<MeeshyTimelineFriseTrack> = listOf(
    MeeshyTimelineFriseTrack(
        id = "fond", name = FriseSampleNames.BACKGROUND, icon = MeeshyIcons.Photo, range = 0.0..15.0,
        height = MeeshyTimelineFriseTrackHeight.Tall, isLocked = true, detail = FriseSampleNames.LOCKED,
    ),
    MeeshyTimelineFriseTrack(id = "texte", name = FriseSampleNames.TEXT, icon = MeeshyIcons.TextFields, range = 2.0..7.0),
    MeeshyTimelineFriseTrack(
        id = "sticker", name = FriseSampleNames.STICKER, icon = MeeshyIcons.Emoji, range = 4.0..9.0,
        keyframes = listOf(MeeshyTimelineFriseKey("k1", 4.05), MeeshyTimelineFriseKey("k2", 6.0), MeeshyTimelineFriseKey("k3", 7.95)),
        detail = FriseSampleNames.KEYFRAMES,
    ),
    MeeshyTimelineFriseTrack(
        id = "son", name = FriseSampleNames.SOUND, icon = MeeshyIcons.Waveform, range = 0.0..15.0, isLocked = true,
        detail = FriseSampleNames.LOCKED,
    ),
)

private fun selection(stateId: String): String? = when (stateId) {
    STATE_CHOSEN, STATE_READ_ONLY, STATE_DISABLED, STATE_THEME -> "sticker"
    STATE_SNAPPED -> "texte"
    STATE_LOCKED -> "fond"
    else -> null
}

private fun frozen(stateId: String, isPressed: Boolean): MeeshyTimelineFriseFrozen? = when {
    stateId == STATE_SNAPPED ->
        MeeshyTimelineFriseFrozen(hold = MeeshyTimelineFriseHold("texte", MeeshyTimelineFrisePart.Move, MeeshyTimelineFriseDrag(4.0..9.0, 9.0)))
    stateId == STATE_CHOSEN && isPressed ->
        MeeshyTimelineFriseFrozen(hold = MeeshyTimelineFriseHold("sticker", MeeshyTimelineFrisePart.End, MeeshyTimelineFriseDrag(4.0..10.5, null)))
    stateId == STATE_ZOOMED -> MeeshyTimelineFriseFrozen(viewport = MeeshyTimelineFriseViewport(3.0, 6.0))
    else -> null
}

private fun commit(
    tracks: List<MeeshyTimelineFriseTrack>,
    id: String,
    range: ClosedRange<Double>,
    part: MeeshyTimelineFrisePart,
): List<MeeshyTimelineFriseTrack> = tracks.map { track ->
    if (track.id != id) {
        track
    } else {
        val shift = range.start - track.range.start
        track.copy(
            range = range,
            keyframes = if (part == MeeshyTimelineFrisePart.Move) track.keyframes.map { it.copy(time = it.time + shift) } else track.keyframes,
        )
    }
}

private fun sampleText(time: Double, style: MeeshyTimelineFriseTimeStyle): String {
    val tenths = (time * 10).roundToInt()
    val decimal = "${tenths / 10},${tenths % 10}"
    return when (style) {
        MeeshyTimelineFriseTimeStyle.Ruler -> "${time.roundToInt()} s"
        MeeshyTimelineFriseTimeStyle.Snap -> "aimanté · $decimal s"
        MeeshyTimelineFriseTimeStyle.Spoken -> "$decimal secondes"
    }
}

// endregion
