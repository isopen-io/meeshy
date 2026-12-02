package me.meeshy.feature.kit

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableDoubleStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.unit.dp
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.roundToLong
import kotlin.math.sin
import me.meeshy.ui.component.kit.LocalMeeshyGlassTone
import me.meeshy.ui.component.kit.LocalMeeshyTrimTrackForcesHeld
import me.meeshy.ui.component.kit.LocalMeeshyTrimTrackForcesPrecise
import me.meeshy.ui.component.kit.MeeshyGlassTone
import me.meeshy.ui.component.kit.MeeshyKitCatalogBackdrop
import me.meeshy.ui.component.kit.MeeshyKitCatalogEntry
import me.meeshy.ui.component.kit.MeeshyKitCatalogState
import me.meeshy.ui.component.kit.MeeshyTrimTrack
import me.meeshy.ui.component.kit.MeeshyTrimTrackHeight
import me.meeshy.ui.component.kit.MeeshyTrimTrackNames
import me.meeshy.ui.component.kit.MeeshyTrimTrackPart
import me.meeshy.ui.component.kit.MeeshyTrimTrackSelection
import me.meeshy.ui.component.kit.MeeshyTrimTrackTimeStyle
import me.meeshy.ui.theme.MeeshyMediaChromeColors
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshySpacing

private const val STATE_WAVE = "onde"
private const val STATE_THUMBNAILS = "vignettes"
private const val STATE_BARE = "nue"
private const val STATE_FULL = "entiere"
private const val STATE_PRECISION = "precision"
private const val STATE_REMOVAL = "retrait"
private const val STATE_TOO_SHORT = "non-coupable"
private const val STATE_NO_PLAYHEAD = "sans-tete"
private const val STATE_NO_READOUT = "sans-releve"
private const val STATE_DISABLED = "desactivee"
private const val STATE_THEME = "theme"

private const val MINIMUM_SPAN = 0.4
private const val SECONDS_PER_MINUTE = 60
private const val MILLIS = 1000
private const val WAVE_SAMPLES = 64
private const val THUMBNAIL_TILES = 12
private val SAMPLE_WIDTH = 320.dp
private val WAVE_HEIGHT = 16.dp

/** Les mots de l'échantillon : des identifiants de développement, pas des textes publiés (fiche K00 §1). */
private object TrimSampleNames {
    const val TRACK = "Piste de coupe"
    const val START = "Début"
    const val END = "Fin"
    const val PLAYHEAD = "Tête de lecture"
    const val HINT = "Maintenir pour régler à la milliseconde"
    const val KEPT = "Gardé"
    const val EXTRACT = "Extrait"
    const val REMOVED = "Retiré"
}

/** Les états de K21, ceux d'iOS : l'onde (A15), les vignettes (O8), la piste nue (C2), la source entière, la précision, le retrait, la source trop courte, sans tête, sans relevé, désactivée, le thème. */
internal val entryK21: MeeshyKitCatalogEntry = MeeshyKitCatalogEntry(
    key = "K21",
    name = "MeeshyTrimTrack",
    states = listOf(
        MeeshyKitCatalogState(id = STATE_WAVE, boardView = "A15", backdrop = MeeshyKitCatalogBackdrop.Dark, isTouchable = true),
        MeeshyKitCatalogState(id = STATE_THUMBNAILS, boardView = "O8", backdrop = MeeshyKitCatalogBackdrop.Dark, isTouchable = true),
        MeeshyKitCatalogState(id = STATE_BARE, boardView = "C2", backdrop = MeeshyKitCatalogBackdrop.Media, isTouchable = true),
        MeeshyKitCatalogState(id = STATE_FULL, backdrop = MeeshyKitCatalogBackdrop.Dark),
        MeeshyKitCatalogState(id = STATE_PRECISION, backdrop = MeeshyKitCatalogBackdrop.Dark),
        MeeshyKitCatalogState(id = STATE_REMOVAL, backdrop = MeeshyKitCatalogBackdrop.Dark),
        MeeshyKitCatalogState(id = STATE_TOO_SHORT, backdrop = MeeshyKitCatalogBackdrop.Dark),
        MeeshyKitCatalogState(id = STATE_NO_PLAYHEAD, backdrop = MeeshyKitCatalogBackdrop.Dark),
        MeeshyKitCatalogState(id = STATE_NO_READOUT, backdrop = MeeshyKitCatalogBackdrop.Dark),
        MeeshyKitCatalogState(id = STATE_DISABLED, backdrop = MeeshyKitCatalogBackdrop.Dark),
        MeeshyKitCatalogState(id = STATE_THEME, backdrop = MeeshyKitCatalogBackdrop.Light, isTouchable = true),
    ),
)

/** Ce que l'hôte passerait à la piste pour un état du catalogue. */
private data class TrimSampleSetting(
    val duration: Double,
    val range: ClosedFloatingPointRange<Double>,
    val playhead: Double?,
    val keptLabel: String?,
    val isTall: Boolean,
)

private fun settingFor(stateId: String): TrimSampleSetting = when (stateId) {
    STATE_THUMBNAILS, STATE_BARE -> TrimSampleSetting(12.0, 2.0..9.0, 4.0, TrimSampleNames.KEPT, isTall = true)
    STATE_FULL -> TrimSampleSetting(48.0, 0.0..48.0, 12.0, TrimSampleNames.KEPT, isTall = false)
    STATE_TOO_SHORT -> TrimSampleSetting(0.3, 0.0..0.3, 0.1, TrimSampleNames.KEPT, isTall = false)
    STATE_REMOVAL -> TrimSampleSetting(48.0, 18.0..33.0, 40.0, TrimSampleNames.REMOVED, isTall = false)
    STATE_NO_PLAYHEAD -> TrimSampleSetting(48.0, 18.0..33.0, null, TrimSampleNames.EXTRACT, isTall = false)
    STATE_NO_READOUT -> TrimSampleSetting(48.0, 18.0..33.0, 24.0, null, isTall = false)
    else -> TrimSampleSetting(48.0, 18.0..33.0, 24.0, TrimSampleNames.EXTRACT, isTall = false)
}

/**
 * L'échantillon d'un état : la vraie piste, vivante (les poignées et la tête se glissent), figée « tenue » pour la tuile du
 * même nom. Le contenu est déterministe : aucune image n'est embarquée.
 */
@Composable
internal fun ContentK21(state: MeeshyKitCatalogState, isPressed: Boolean) {
    val setting = remember(state.id) { settingFor(state.id) }
    var range by remember(state.id) { mutableStateOf(setting.range) }
    val head = remember(state.id) { mutableDoubleStateOf(setting.playhead ?: 0.0) }
    val held = if (state.id == STATE_PRECISION || isPressed) MeeshyTrimTrackPart.Start else null
    CompositionLocalProvider(
        LocalMeeshyGlassTone provides if (state.id == STATE_THEME) MeeshyGlassTone.Theme else MeeshyGlassTone.Deep,
        LocalMeeshyTrimTrackForcesHeld provides held,
        LocalMeeshyTrimTrackForcesPrecise provides (state.id == STATE_PRECISION),
    ) {
        MeeshyTrimTrack(
            names = MeeshyTrimTrackNames(
                track = TrimSampleNames.TRACK, start = TrimSampleNames.START, end = TrimSampleNames.END,
                playhead = TrimSampleNames.PLAYHEAD, precisionHint = TrimSampleNames.HINT,
            ),
            range = range,
            onRangeChange = { range = it },
            duration = setting.duration,
            minimumSpan = MINIMUM_SPAN,
            timeText = ::sampleText,
            modifier = Modifier.width(SAMPLE_WIDTH).padding(top = if (state.id == STATE_PRECISION) MeeshySpacing.xxxl else 0.dp),
            keptText = setting.keptLabel?.let { "$it ${sampleText(range.endInclusive - range.start, MeeshyTrimTrackTimeStyle.Clock)}" },
            playhead = if (setting.playhead == null) null else ({ head.doubleValue }),
            onSeek = if (setting.playhead == null) null else ({ head.doubleValue = it }),
            selection = if (state.id == STATE_REMOVAL) MeeshyTrimTrackSelection.Removed else MeeshyTrimTrackSelection.Kept,
            height = if (setting.isTall) MeeshyTrimTrackHeight.Tall else MeeshyTrimTrackHeight.Regular,
            enabled = state.id != STATE_DISABLED,
        ) {
            SampleContent(isTall = setting.isTall)
        }
    }
}

private fun sampleText(time: Double, style: MeeshyTrimTrackTimeStyle): String {
    val millis = (time * MILLIS).roundToLong()
    val seconds = millis / MILLIS
    val clock = "${seconds / SECONDS_PER_MINUTE}:${(seconds % SECONDS_PER_MINUTE).toString().padStart(2, '0')}"
    return when (style) {
        MeeshyTrimTrackTimeStyle.Clock -> clock
        MeeshyTrimTrackTimeStyle.Precise -> "$clock.${(millis % MILLIS).toString().padStart(3, '0')}"
        MeeshyTrimTrackTimeStyle.Spoken -> "$seconds s ${millis % MILLIS} ms"
    }
}

/** Le contenu de l'hôte : une onde, ou des vignettes avec l'onde dessous. */
@Composable
private fun SampleContent(isTall: Boolean) {
    if (!isTall) {
        Wave(Modifier.fillMaxSize().padding(vertical = MeeshySpacing.sm))
        return
    }
    Column(Modifier.fillMaxSize()) {
        Row(Modifier.fillMaxWidth().weight(1f)) {
            repeat(THUMBNAIL_TILES) { index ->
                val first = if (index % 2 == 0) MeeshyPalette.Indigo500 else MeeshyPalette.Purple500
                Box(
                    Modifier
                        .weight(1f)
                        .fillMaxHeight()
                        .background(Brush.linearGradient(listOf(first, MeeshyPalette.Indigo300))),
                )
            }
        }
        Wave(Modifier.fillMaxWidth().height(WAVE_HEIGHT))
    }
}

@Composable
private fun Wave(modifier: Modifier) {
    val ink = MeeshyMediaChromeColors.OnMediaMuted
    Canvas(modifier) {
        val slot = size.width / WAVE_SAMPLES
        for (index in 0 until WAVE_SAMPLES) {
            val level = 0.25f + 0.7f * abs(sin(index * 0.7f) * cos(index * 0.23f))
            val barHeight = (size.height * level).coerceAtLeast(2.dp.toPx())
            drawRoundRect(
                color = ink,
                topLeft = Offset(index * slot, (size.height - barHeight) / 2f),
                size = Size((slot - 1.dp.toPx()).coerceAtLeast(1f), barHeight),
                cornerRadius = CornerRadius(slot / 2f),
            )
        }
    }
}
