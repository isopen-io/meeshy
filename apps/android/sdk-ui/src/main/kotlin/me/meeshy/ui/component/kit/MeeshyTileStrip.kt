package me.meeshy.ui.component.kit

import androidx.compose.animation.core.tween
import androidx.compose.foundation.gestures.animateScrollBy
import androidx.compose.foundation.gestures.scrollBy
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.key
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.RoundRect
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.drawscope.clipPath
import androidx.compose.ui.layout.layout
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.DpSize
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.offset
import kotlinx.coroutines.flow.first
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.haptics.rememberMeeshyHaptics
import me.meeshy.ui.theme.MeeshyFontSize
import me.meeshy.ui.theme.MeeshyTheme

/**
 * **La bande de vignettes** (K19) : une rangée de vignettes à aperçu d'où l'on choisit UNE option. Elle défile, se centre ou
 * se replie en grille, cercle la courante et s'estompe au bord derrière lequel il reste des vignettes.
 *
 * Un composant CONTRÔLÉ et AGNOSTIQUE : [selection] appartient à l'hôte, qui l'applique tout de suite ; la bande ne garde
 * rien et ne connaît ni filtre, ni look, ni cadre, ni police : l'aperçu est celui de [preview], rogné à la forme de la
 * vignette. Aucune matière (le verre, la plaque ou la pilule qui la portent viennent d'ailleurs), aucune chaîne fabriquée :
 * l'hôte passe titres, noms et aides, déjà traduits.
 *
 * - Sans vignette, la bande ne rend rien, ni hauteur ni marge.
 * - [label] nomme le groupe pour le lecteur d'écran ; il est obligatoire. Une vignette sans titre porte un `accessibilityLabel`.
 * - [enabled] faux désactive la bande entière (vignettes à 40 %, annoncées, non activables).
 * - [underlay] peint UNE surface de l'hôte sous les vignettes visibles de la disposition `Strip`, masquée à leur forme ;
 *   la géométrie donne leurs cadres dans la zone visible.
 * - En carrousel, les noms sont ceux de la courante seule, sous la bande.
 * - [pressedTile] fige une vignette « pressée » : l'instantané et le catalogue ne tiennent pas un doigt sur l'écran.
 *
 * Optimisée : les vignettes ne se recomposent que si leur état change (deux au plus quand la sélection change), l'appui et
 * le cercle se jouent en phase de dessin, l'estompe ne lit le défilement qu'en phase de dessin, défiler ne recompose
 * aucune vignette. Les fermetures de l'hôte ne sont pas comparées : il les garde stables, et signale un aperçu neuf par
 * [MeeshyTile.previewVersion].
 *
 * Android : la cible tactile de 48 dp tient DANS la bande (la vignette y est centrée) : Compose ne prend aucun toucher hors
 * des bornes de la mise en page. Le cercle déborde l'aperçu de 4 dp : la réserve vit DANS le défilement (sans quoi il la
 * couperait) et se retire dehors, pour que la bande garde l'encombrement des vignettes.
 *
 * Pendant iOS : `MeeshyTileStrip`.
 */
@Composable
public fun <T> MeeshyTileStrip(
    tiles: List<MeeshyTile<T>>,
    selection: T?,
    label: String,
    onSelect: (T) -> Unit,
    modifier: Modifier = Modifier,
    layout: MeeshyTileStripLayout = MeeshyTileStripLayout.Strip,
    tileSize: DpSize = DpSize(MeeshyTileMetrics.DEFAULT_WIDTH, MeeshyTileMetrics.DEFAULT_HEIGHT),
    names: MeeshyTileNames = MeeshyTileNames.Each,
    selectionStyle: MeeshyTileSelectionStyle = MeeshyTileSelectionStyle.Ring,
    surface: MeeshyTileSurface = MeeshyTileSurface.OnMedia,
    inset: Dp = 0.dp,
    revealsSelection: Boolean = true,
    isSolo: Boolean = false,
    haptic: MeeshyTileHaptic = MeeshyTileHaptic.Light,
    enabled: Boolean = true,
    currentGestures: MeeshyTileCurrentGestures? = null,
    onVisibleRange: ((IntRange?) -> Unit)? = null,
    onScrollingChange: ((Boolean) -> Unit)? = null,
    pressedTile: T? = null,
    underlay: (@Composable (MeeshyTileStripGeometry) -> Unit)? = null,
    preview: @Composable (tile: MeeshyTile<T>, state: MeeshyTileState) -> Unit,
) {
    val shown = MeeshyTileStripRule.shown(tiles, selection, isSolo)
    if (shown.isEmpty()) return
    assert(label.isNotEmpty()) { "MeeshyTileStrip : le nom du groupe est obligatoire et non vide" }
    assert(tiles.all { it.hasAccessibleName }) { "MeeshyTileStrip : une vignette sans titre doit porter un accessibilityLabel" }

    val latestSelection = rememberUpdatedState(selection)
    val latestOnSelect = rememberUpdatedState(onSelect)
    val haptics = rememberMeeshyHaptics()
    val activate: (MeeshyTile<T>) -> Unit = remember(haptic, haptics) {
        { tile ->
            MeeshyTileStripTrigger.perform(
                tapped = tile.id,
                selection = latestSelection.value,
                isEnabled = true,
                haptic = haptic,
                play = { haptics.light() },
                onSelect = { chosen -> latestOnSelect.value(chosen) },
            )
        }
    }
    val previews = remember { MeeshyTilePreviews(preview) }
    SideEffect { previews.preview = preview }
    val configuration = remember(tileSize, names, layout, selectionStyle, surface, enabled) {
        MeeshyTileConfiguration(
            tileWidth = tileSize.width,
            tileHeight = tileSize.height,
            namesOnTile = MeeshyTileStripRule.namesOnEachTile(names, layout),
            selectionStyle = selectionStyle,
            surface = surface,
            enabled = enabled,
            fillsWidth = layout.isGrid,
        )
    }
    val showsCurrentName = MeeshyTileStripRule.nameUnderStrip(names, layout)

    when (layout) {
        is MeeshyTileStripLayout.Carousel -> MeeshyTileCarousel(
            tiles = shown,
            selection = selection,
            label = label,
            dimsNeighbours = layout.dimsNeighbours,
            configuration = configuration,
            showsCurrentName = showsCurrentName,
            pressedTile = pressedTile,
            isSolo = isSolo,
            haptic = haptic,
            gestures = currentGestures,
            onSelect = onSelect,
            previews = previews,
            modifier = modifier,
        )
        else -> Column(
            modifier = modifier.selectableGroup().semantics { contentDescription = label },
            verticalArrangement = Arrangement.spacedBy(MeeshyTileMetrics.NAME_GAP),
        ) {
            val cell: @Composable (MeeshyTile<T>, Modifier) -> Unit = { tile, cellModifier ->
                MeeshyTileCell(
                    tile = tile,
                    isSelected = tile.id == selection,
                    isNeighbour = false,
                    forcedPressed = pressedTile != null && pressedTile == tile.id,
                    configuration = configuration,
                    previews = previews,
                    onActivate = activate,
                    modifier = cellModifier,
                    gestures = currentGestures,
                )
            }
            if (layout is MeeshyTileStripLayout.Grid) {
                TileGrid(shown, layout.columns.coerceAtLeast(1), inset, cell)
            } else {
                ScrollingTiles(
                    shown = shown,
                    selection = selection,
                    configuration = configuration,
                    inset = inset,
                    revealsSelection = revealsSelection,
                    isSolo = isSolo,
                    onVisibleRange = onVisibleRange,
                    onScrollingChange = onScrollingChange,
                    underlay = underlay,
                    cell = cell,
                )
            }
            if (showsCurrentName) CurrentName(shown, selection, surface)
        }
    }
}

// region La bande qui défile

/**
 * La rangée qui défile : un seul calque hors écran, et seulement s'il y a débordement ; jamais de barre. La courante est
 * centrée à l'apparition (sans animation) et à chaque changement (250 ms, immédiat sous « réduire les animations »).
 */
@Composable
private fun <T> ScrollingTiles(
    shown: List<MeeshyTile<T>>,
    selection: T?,
    configuration: MeeshyTileConfiguration,
    inset: Dp,
    revealsSelection: Boolean,
    isSolo: Boolean,
    onVisibleRange: ((IntRange?) -> Unit)?,
    onScrollingChange: ((Boolean) -> Unit)?,
    underlay: (@Composable (MeeshyTileStripGeometry) -> Unit)?,
    cell: @Composable (MeeshyTile<T>, Modifier) -> Unit,
) {
    val list = rememberLazyListState()
    val density = LocalDensity.current
    val reduceMotion = LocalReduceMotion.current
    val isRightToLeft = LocalLayoutDirection.current == LayoutDirection.Rtl
    val padding = inset + MeeshyTileMetrics.RESERVE
    val geometry = remember(configuration.footprintWidth, configuration.tileHeight, padding, shown.size) {
        MeeshyTileStripGeometry(
            tileWidth = configuration.footprintWidth.value,
            tileHeight = configuration.tileHeight.value,
            spacing = MeeshyTileMetrics.SPACING.value,
            inset = padding.value,
            count = shown.size,
        )
    }
    val fades = rememberTileEdgeFades(list, geometry, density, reduceMotion)
    val keys = remember { MeeshyTileKeys<T>() }
    LaunchedEffect(shown) { keys.retain(shown.map { it.id }) }
    MonitorTileScroll(list, geometry, density, onVisibleRange, onScrollingChange)

    if (revealsSelection && !isSolo) {
        val latestShown = rememberUpdatedState(shown)
        val reveal = remember { RevealMemory() }
        LaunchedEffect(selection, reduceMotion, density) {
            val index = latestShown.value.indexOfFirst { it.id == selection }
            if (index < 0) return@LaunchedEffect
            val isFirst = reveal.isFirst
            reveal.isFirst = false
            val viewport = snapshotFlow { list.layoutInfo.viewportSize.width }.first { it > 0 }
            val pitchPx = with(density) { geometry.pitch.dp.toPx() }
            val centre = with(density) { (padding + configuration.footprintWidth / 2).toPx() } + index * pitchPx
            val delta = centre - viewport / 2f - list.scrolledPx(pitchPx)
            if (isFirst || reduceMotion) list.scrollBy(delta) else list.animateScrollBy(delta, tween(durationMillis = MeeshyTileRecipe.REVEAL_MILLIS))
        }
    }

    Box(Modifier.keepingFootprint(MeeshyTileMetrics.RESERVE)) {
        if (underlay != null) {
            TileUnderlay(list, geometry, configuration, density, isRightToLeft, underlay, Modifier.matchParentSize())
        }
        LazyRow(
            state = list,
            modifier = Modifier.fadingEdges(fades, isRightToLeft),
            contentPadding = PaddingValues(horizontal = padding, vertical = MeeshyTileMetrics.RESERVE),
            horizontalArrangement = Arrangement.spacedBy(MeeshyTileMetrics.SPACING),
            userScrollEnabled = !isSolo,
        ) {
            items(shown, key = { keys.of(it.id) }) { tile -> cell(tile, Modifier) }
        }
    }
}

/** Le premier centrage ne s'anime pas : la bande s'ouvre sur la courante. */
private class RevealMemory {
    var isFirst: Boolean = true
}

/**
 * La réserve du cercle vit DANS le défilement et se retire dehors : la rangée est mesurée plus large de deux réserves, puis
 * posée décalée, pour que la bande garde l'encombrement des vignettes (pas de marge fantôme autour d'elle).
 */
private fun Modifier.keepingFootprint(reserve: Dp): Modifier = layout { measurable, constraints ->
    val outset = reserve.roundToPx()
    val placeable = measurable.measure(constraints.offset(horizontal = 2 * outset))
    layout((placeable.width - 2 * outset).coerceAtLeast(0), (placeable.height - 2 * outset).coerceAtLeast(0)) {
        placeable.place(-outset, -outset)
    }
}

/**
 * Le calque de dessous : UNE surface de l'hôte, masquée à la forme des vignettes visibles. Il lit le défilement dans SA
 * portée de composition : défiler ne recompose que lui, jamais les vignettes ni la bande.
 */
@Composable
private fun TileUnderlay(
    list: LazyListState,
    base: MeeshyTileStripGeometry,
    configuration: MeeshyTileConfiguration,
    density: Density,
    isRightToLeft: Boolean,
    underlay: @Composable (MeeshyTileStripGeometry) -> Unit,
    modifier: Modifier,
) {
    val pitchPx = with(density) { base.pitch.dp.toPx() }
    val geometry = base.scrolled(to = list.scrolledPx(pitchPx) / density.density, viewport = list.layoutInfo.viewportSize.width / density.density)
    val path = remember { Path() }
    Box(
        modifier = modifier.drawWithContent {
            val range = geometry.visibleRange
            if (range == null) return@drawWithContent
            path.reset()
            val reservePx = MeeshyTileMetrics.RESERVE.toPx()
            val radius = CornerRadius(MeeshyTileMetrics.RADIUS.toPx())
            range.forEach { index ->
                val frame = geometry.viewportFrame(index)
                val width = configuration.tileWidth.toPx()
                val left = frame.x * density.density + (frame.width * density.density - width) / 2f
                val x = if (isRightToLeft) size.width - left - width else left
                path.addRoundRect(RoundRect(Rect(x, reservePx, x + width, reservePx + frame.height * density.density), radius))
            }
            clipPath(path) { this@drawWithContent.drawContent() }
        },
    ) { underlay(geometry) }
}

// endregion

// region La grille

/** La grille repliée : des colonnes égales aux proportions de la vignette, jamais d'estompe ; la dernière rangée garde ses colonnes. */
@Composable
private fun <T> TileGrid(
    shown: List<MeeshyTile<T>>,
    columns: Int,
    inset: Dp,
    cell: @Composable (MeeshyTile<T>, Modifier) -> Unit,
) {
    val rows = remember(shown, columns) { shown.chunked(columns) }
    val keys = remember { MeeshyTileKeys<T>() }
    Column(
        modifier = Modifier.fillMaxWidth().padding(horizontal = inset),
        verticalArrangement = Arrangement.spacedBy(MeeshyTileMetrics.ROW_SPACING),
    ) {
        rows.forEach { row ->
            Row(horizontalArrangement = Arrangement.spacedBy(MeeshyTileMetrics.SPACING)) {
                row.forEach { tile -> key(keys.of(tile.id)) { cell(tile, Modifier.weight(1f)) } }
                repeat(columns - row.size) { Spacer(Modifier.weight(1f)) }
            }
        }
    }
}

// endregion

/** Le nom de la courante, seul, sous la bande : une ligne qui grandit avec la taille de police, que le lecteur d'écran n'entend pas (la valeur du groupe le dit). */
@Composable
private fun <T> CurrentName(shown: List<MeeshyTile<T>>, selection: T?, surface: MeeshyTileSurface) {
    val title = shown.firstOrNull { it.id == selection }?.title?.takeIf { it.isNotEmpty() } ?: return
    val ink = MeeshyTileRecipe.resolve(surface, MeeshyTileSelectionStyle.Ring, isSelected = false).toneColor(MeeshyTheme.tokens.textPrimary)
    Text(
        text = title,
        color = ink,
        fontSize = MeeshyFontSize.footnote,
        fontWeight = FontWeight.SemiBold,
        maxLines = 1,
        modifier = Modifier.clearAndSetSemantics { },
    )
}
