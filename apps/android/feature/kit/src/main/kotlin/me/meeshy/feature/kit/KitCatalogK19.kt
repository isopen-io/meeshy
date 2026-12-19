package me.meeshy.feature.kit

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.DpSize
import androidx.compose.ui.unit.dp
import me.meeshy.ui.component.kit.MeeshyKitCatalogBackdrop
import me.meeshy.ui.component.kit.MeeshyKitCatalogEntry
import me.meeshy.ui.component.kit.MeeshyKitCatalogState
import me.meeshy.ui.component.kit.MeeshyTile
import me.meeshy.ui.component.kit.MeeshyTileNames
import me.meeshy.ui.component.kit.MeeshyTileSelectionStyle
import me.meeshy.ui.component.kit.MeeshyTileState
import me.meeshy.ui.component.kit.MeeshyTileStrip
import me.meeshy.ui.component.kit.MeeshyTileStripLayout
import me.meeshy.ui.component.kit.MeeshyTileSurface
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshyFontSize
import me.meeshy.ui.theme.MeeshyMediaChromeColors
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme

private const val STATE_STRIP = "bande"
private const val STATE_OVERFLOW = "bande-deborde"
private const val STATE_MIDDLE = "bande-milieu"
private const val STATE_CAROUSEL = "carrousel"
private const val STATE_GRID = "grille"
private const val STATE_FILL = "plein"
private const val STATE_WAITING = "attente"
private const val STATE_DISABLED = "desactive"
private const val STATE_SOLO = "solo"
private const val STATE_THEME = "theme"

private val SAMPLE_WIDTH = 320.dp
private val SAMPLE_TILE = DpSize(50.dp, 64.dp)

/** Les noms de l'échantillon : des identifiants de développement, pas des textes publiés (fiche K00 §1). */
private object TileSampleNames {
    const val LOOKS = "Looks"
    const val EFFECTS = "Effets"
    const val TRANSITIONS = "Transitions"
    const val FONTS = "Polices"
    const val FONT_SAMPLE = "Aa"
}

/** Les états de K19, ceux d'iOS : la bande (O6), son débord au début et au milieu, le carrousel (A10), la grille (S4), la courante pleine (A2), l'attente, le désactivé, le solo, le thème. */
internal val entryK19: MeeshyKitCatalogEntry = MeeshyKitCatalogEntry(
    key = "K19",
    name = "MeeshyTileStrip",
    states = listOf(
        MeeshyKitCatalogState(id = STATE_STRIP, boardView = "O6", backdrop = MeeshyKitCatalogBackdrop.Dark, isTouchable = true),
        MeeshyKitCatalogState(id = STATE_OVERFLOW, backdrop = MeeshyKitCatalogBackdrop.Dark),
        MeeshyKitCatalogState(id = STATE_MIDDLE, backdrop = MeeshyKitCatalogBackdrop.Dark),
        MeeshyKitCatalogState(id = STATE_CAROUSEL, boardView = "A10", backdrop = MeeshyKitCatalogBackdrop.Dark),
        MeeshyKitCatalogState(id = STATE_GRID, boardView = "S4", backdrop = MeeshyKitCatalogBackdrop.Dark),
        MeeshyKitCatalogState(id = STATE_FILL, boardView = "A2", backdrop = MeeshyKitCatalogBackdrop.Dark),
        MeeshyKitCatalogState(id = STATE_WAITING, backdrop = MeeshyKitCatalogBackdrop.Dark),
        MeeshyKitCatalogState(id = STATE_DISABLED, backdrop = MeeshyKitCatalogBackdrop.Dark),
        MeeshyKitCatalogState(id = STATE_SOLO, backdrop = MeeshyKitCatalogBackdrop.Dark),
        MeeshyKitCatalogState(id = STATE_THEME, backdrop = MeeshyKitCatalogBackdrop.Light),
    ),
)

/**
 * L'échantillon d'un état : la vraie bande, vivante (la sélection se change au toucher), figée « pressée » pour la tuile du
 * même nom. Les aperçus sont des dégradés de la palette, aucune image n'est embarquée.
 */
@Composable
internal fun ContentK19(state: MeeshyKitCatalogState, isPressed: Boolean) {
    var selection by remember(state.id) { mutableStateOf<String?>(initialSelection(state.id)) }
    val onSelect: (String) -> Unit = { selection = it }
    val width = Modifier.width(SAMPLE_WIDTH)
    when (state.id) {
        STATE_OVERFLOW, STATE_MIDDLE -> MeeshyTileStrip(MANY_LOOKS, selection, TileSampleNames.LOOKS, onSelect, width, tileSize = SAMPLE_TILE, preview = { tile, state -> gradient(tile, state) })
        STATE_CAROUSEL -> MeeshyTileStrip(
            LOOKS, selection, TileSampleNames.EFFECTS, onSelect, width,
            layout = MeeshyTileStripLayout.Carousel(dimsNeighbours = true), tileSize = DpSize(48.dp, 62.dp), names = MeeshyTileNames.Current,
            preview = { tile, state -> gradient(tile, state) },
        )
        STATE_GRID -> MeeshyTileStrip(
            MANY_LOOKS, selection, TileSampleNames.TRANSITIONS, onSelect, width,
            layout = MeeshyTileStripLayout.Grid(columns = 4), tileSize = DpSize(70.dp, 56.dp), preview = { tile, state -> gradient(tile, state) },
        )
        STATE_FILL -> MeeshyTileStrip(
            FONTS, selection, TileSampleNames.FONTS, onSelect, width,
            tileSize = DpSize(52.dp, 52.dp), names = MeeshyTileNames.None, selectionStyle = MeeshyTileSelectionStyle.Fill, preview = { tile, state -> sampleText(tile, state) },
        )
        STATE_WAITING -> MeeshyTileStrip(
            WAITING_LOOKS, selection, TileSampleNames.LOOKS, onSelect, width, tileSize = SAMPLE_TILE, preview = { _, _ -> },
        )
        STATE_DISABLED -> strip(width, selection, onSelect, isPressed, enabled = false)
        STATE_SOLO -> strip(width, selection, onSelect, isPressed, isSolo = true)
        STATE_THEME -> strip(
            width.background(MeeshyTheme.tokens.backgroundPrimary).padding(MeeshySpacing.sm), selection, onSelect, isPressed,
            surface = MeeshyTileSurface.Theme,
        )
        else -> strip(width, selection, onSelect, isPressed)
    }
}

@Composable
private fun strip(
    modifier: Modifier,
    selection: String?,
    onSelect: (String) -> Unit,
    isPressed: Boolean,
    enabled: Boolean = true,
    isSolo: Boolean = false,
    surface: MeeshyTileSurface = MeeshyTileSurface.OnMedia,
) {
    MeeshyTileStrip(
        tiles = LOOKS,
        selection = selection,
        label = TileSampleNames.LOOKS,
        onSelect = onSelect,
        modifier = modifier,
        tileSize = SAMPLE_TILE,
        surface = surface,
        isSolo = isSolo,
        enabled = enabled,
        pressedTile = if (isPressed) LOOKS.firstOrNull { it.id != selection }?.id else null,
        preview = { tile, state -> gradient(tile, state) },
    )
}

// region Aperçus

@Composable
private fun gradient(tile: MeeshyTile<String>, @Suppress("UNUSED_PARAMETER") state: MeeshyTileState) {
    val colors = PALETTE[indexOf(tile.id) % PALETTE.size]
    Box(Modifier.fillMaxSize().background(Brush.linearGradient(colors)))
}

@Composable
private fun sampleText(@Suppress("UNUSED_PARAMETER") tile: MeeshyTile<String>, state: MeeshyTileState) {
    Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
        Text(
            text = TileSampleNames.FONT_SAMPLE,
            fontSize = MeeshyFontSize.title,
            fontWeight = FontWeight.Bold,
            color = if (state.isSelected) MeeshyPalette.Indigo950 else MeeshyMediaChromeColors.OnMedia,
        )
    }
}

// endregion

// region Données

private val LOOKS: List<MeeshyTile<String>> = listOf("Aucun", "Chaud", "Froid", "Mono", "Vif", "Doux", "Film").map { MeeshyTile(id = it, title = it) }

private val MANY_LOOKS: List<MeeshyTile<String>> =
    listOf("Aucun", "Chaud", "Froid", "Mono", "Vif", "Doux", "Film", "Aube", "Nuit", "Sépia", "Néon", "Mat").map { MeeshyTile(id = it, title = it) }

private val FONTS: List<MeeshyTile<String>> =
    listOf("Classique", "Moderne", "Fin", "Gras", "Script").map { MeeshyTile(id = it, title = "", accessibilityLabel = it) }

private val WAITING_LOOKS: List<MeeshyTile<String>> =
    listOf("Aucun", "Chaud", "Froid", "Mono", "Vif").map { MeeshyTile(id = it, title = it, placeholderIcon = MeeshyIcons.Photo) }

private val PALETTE: List<List<Color>> = listOf(
    listOf(MeeshyPalette.Indigo300, MeeshyPalette.Indigo600),
    listOf(MeeshyPalette.Amber500, MeeshyPalette.Indigo700),
    listOf(MeeshyPalette.Indigo400, MeeshyPalette.Indigo900),
    listOf(MeeshyPalette.Indigo200, MeeshyPalette.Indigo500),
    listOf(MeeshyPalette.Indigo600, MeeshyPalette.Indigo950),
    listOf(MeeshyPalette.Indigo100, MeeshyPalette.Indigo400),
)

private fun indexOf(id: String): Int = (MANY_LOOKS + FONTS).indexOfFirst { it.id == id }.coerceAtLeast(0)

private fun initialSelection(stateId: String): String = when (stateId) {
    STATE_MIDDLE -> "Sépia"
    STATE_FILL -> "Moderne"
    STATE_GRID -> "Froid"
    STATE_CAROUSEL -> "Mono"
    else -> "Chaud"
}

// endregion
