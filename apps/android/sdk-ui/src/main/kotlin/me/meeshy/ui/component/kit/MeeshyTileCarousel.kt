package me.meeshy.ui.component.kit

import androidx.compose.animation.core.tween
import androidx.compose.foundation.gestures.animateScrollBy
import androidx.compose.foundation.gestures.scrollBy
import androidx.compose.foundation.gestures.snapping.rememberSnapFlingBehavior
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.State
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.ProgressBarRangeInfo
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.disabled
import androidx.compose.ui.semantics.progressBarRangeInfo
import androidx.compose.ui.semantics.setProgress
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import kotlin.math.roundToInt
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.collectLatest
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.haptics.rememberMeeshyHaptics
import me.meeshy.ui.theme.MeeshyControlSize
import me.meeshy.ui.theme.MeeshyFontSize
import me.meeshy.ui.theme.MeeshyTheme

/**
 * **Le carrousel** : la vignette centrée est la courante. Le défilement s'aimante au centre ; celle qui passe au centre est
 * choisie (un `onSelect` par changement), et au repos la bande rejoint la courante. Toucher une voisine la choisit et la
 * centre. Un seul élément ajustable pour le lecteur d'écran : son nom est le groupe, sa valeur celui de la courante, et
 * « suivant / précédent » (le réglage du système) le déplace d'un pas.
 *
 * Un défilement que la bande fait d'elle-même (ouverture, toucher sur une voisine) ne choisit personne en chemin :
 * [MeeshyTileStripFollow] le sait. Le repos est détecté par l'état du défilement, puis attendu `REST_MILLIS` ; la tâche est
 * annulée quand l'écran est quitté. Aucune vignette n'est recomposée par le défilement : le centre se lit hors composition.
 */
@Composable
internal fun <T> MeeshyTileCarousel(
    tiles: List<MeeshyTile<T>>,
    selection: T?,
    label: String,
    dimsNeighbours: Boolean,
    configuration: MeeshyTileConfiguration,
    showsCurrentName: Boolean,
    pressedTile: T?,
    isSolo: Boolean,
    haptic: MeeshyTileHaptic,
    gestures: MeeshyTileCurrentGestures?,
    onSelect: (T) -> Unit,
    previews: MeeshyTilePreviews<T>,
    modifier: Modifier = Modifier,
) {
    val density = LocalDensity.current
    val reduceMotion = LocalReduceMotion.current
    val haptics = rememberMeeshyHaptics()
    val latestTiles = rememberUpdatedState(tiles)
    val latestSelection = rememberUpdatedState(selection)
    val latestOnSelect = rememberUpdatedState(onSelect)
    val pitchPx = with(density) { (configuration.footprintWidth + MeeshyTileMetrics.SPACING).toPx() }
    val latestPitch = rememberUpdatedState(pitchPx)
    val latestReduce = rememberUpdatedState(reduceMotion)
    val latestHaptic = rememberUpdatedState(haptic)
    val latestEnabled = rememberUpdatedState(configuration.enabled)
    val chosenIndex = tiles.indexOfFirst { it.id == selection }.takeIf { it >= 0 }
    val list = rememberLazyListState(initialFirstVisibleItemIndex = chosenIndex ?: 0)
    val centered = remember(list, pitchPx) {
        derivedStateOf { MeeshyTileStripRule.centeredIndex(list.scrolledPx(pitchPx), pitchPx, latestTiles.value.size) }
    }
    val follow = remember { MeeshyTileStripFollow() }
    val keys = remember { MeeshyTileKeys<T>() }
    LaunchedEffect(tiles) { keys.retain(tiles.map { it.id }) }

    fun chosenNow(): Int? = latestTiles.value.indexOfFirst { it.id == latestSelection.value }.takeIf { it >= 0 }

    val select: (Int) -> Unit = remember(haptics) {
        { index ->
            val tile = latestTiles.value.getOrNull(index)
            if (tile != null) {
                MeeshyTileStripTrigger.perform(
                    tapped = tile.id,
                    selection = latestSelection.value,
                    isEnabled = latestEnabled.value && tile.isEnabled,
                    haptic = latestHaptic.value,
                    play = { haptics.light() },
                    onSelect = { chosen -> latestOnSelect.value(chosen) },
                )
            }
        }
    }
    val activate: (MeeshyTile<T>) -> Unit = remember(select) {
        { tile -> select(latestTiles.value.indexOfFirst { it.id == tile.id }) }
    }
    val scrollTo: suspend (Int, Boolean) -> Unit = { index, animated ->
        val delta = index * latestPitch.value - list.scrolledPx(latestPitch.value)
        if (!animated || latestReduce.value) list.scrollBy(delta) else list.animateScrollBy(delta, tween(durationMillis = MeeshyTileRecipe.REVEAL_MILLIS))
    }

    LaunchedEffect(list) {
        val start = chosenNow() ?: 0
        var opening: Int? = start
        follow.begin(start)
        follow.centered(start, chosen = chosenNow(), selects = false)
        snapshotFlow { centered.value }.collect { index ->
            if (index == null) return@collect
            opening?.let {
                opening = null
                if (index == it) return@collect
            }
            follow.centered(index, chosen = chosenNow(), selects = true)?.let(select)
        }
    }
    val previous = remember { SelectionMemory(selection) }
    LaunchedEffect(selection) {
        if (previous.value == selection) return@LaunchedEffect
        previous.value = selection
        val index = chosenNow() ?: return@LaunchedEffect
        val destination = follow.chose(index) ?: return@LaunchedEffect
        scrollTo(destination, true)
    }
    LaunchedEffect(list) {
        var hasMoved = false
        snapshotFlow { list.isScrollInProgress }.collectLatest { moving ->
            if (moving) {
                hasMoved = true
                return@collectLatest
            }
            if (!hasMoved) return@collectLatest
            delay(MeeshyTileRecipe.REST_MILLIS.toLong())
            when (val rest = follow.settled(chosenNow(), selects = true)) {
                MeeshyTileStripFollow.Rest.Nothing -> Unit
                is MeeshyTileStripFollow.Rest.Choose -> select(rest.index)
                is MeeshyTileStripFollow.Rest.Rejoin -> scrollTo(rest.index, true)
            }
        }
    }

    val value = MeeshyTileStripAccessibility.value(tiles, selection)
    val lastIndex = (tiles.size - 1).coerceAtLeast(0)
    Column(
        modifier = modifier.clearAndSetSemantics {
            contentDescription = label
            stateDescription = value
            progressBarRangeInfo = ProgressBarRangeInfo(
                current = (chosenIndex ?: 0).toFloat(),
                range = 0f..lastIndex.toFloat(),
                steps = (tiles.size - 2).coerceAtLeast(0),
            )
            if (configuration.enabled) {
                setProgress { target ->
                    select(target.roundToInt().coerceIn(0, lastIndex))
                    true
                }
            } else {
                disabled()
            }
            if (gestures != null) customActions = gestureActions(gestures)
        },
        verticalArrangement = Arrangement.spacedBy(MeeshyTileMetrics.NAME_GAP),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        BoxWithConstraints(Modifier.fillMaxWidth()) {
            val side = ((maxWidth - configuration.footprintWidth) / 2).coerceAtLeast(0.dp)
            val trackHeight = maxOf(configuration.tileHeight + MeeshyTileMetrics.RESERVE * 2, MeeshyControlSize.tapTarget * 2)
            LazyRow(
                state = list,
                flingBehavior = rememberSnapFlingBehavior(list),
                contentPadding = PaddingValues(horizontal = side),
                horizontalArrangement = Arrangement.spacedBy(MeeshyTileMetrics.SPACING),
                verticalAlignment = Alignment.CenterVertically,
                userScrollEnabled = !isSolo,
                modifier = Modifier.fillMaxWidth().height(trackHeight),
            ) {
                itemsIndexed(tiles, key = { _, tile -> keys.of(tile.id) }) { _, tile ->
                    val isSelected = tile.id == selection
                    MeeshyTileCell(
                        tile = tile,
                        isSelected = isSelected,
                        isNeighbour = dimsNeighbours && !isSelected,
                        forcedPressed = pressedTile != null && pressedTile == tile.id,
                        configuration = configuration,
                        previews = previews,
                        onActivate = activate,
                        gestures = gestures,
                        announcesChoice = false,
                    )
                }
            }
        }
        if (showsCurrentName) CenteredName(tiles, centered, chosenIndex, configuration.surface)
    }
}

/**
 * Le nom de la vignette AU CENTRE (la courante au repos), seul sous la piste, comme iOS : il suit ce que l'œil regarde
 * pendant que la bande défile. Il lit le centre dans SA portée : seul ce texte se recompose quand le centre change.
 */
@Composable
private fun <T> CenteredName(tiles: List<MeeshyTile<T>>, centered: State<Int?>, chosenIndex: Int?, surface: MeeshyTileSurface) {
    val index = centered.value ?: chosenIndex ?: return
    val title = tiles.getOrNull(index)?.title?.takeIf { it.isNotEmpty() } ?: return
    val ink = MeeshyTileRecipe.resolve(surface, MeeshyTileSelectionStyle.Ring, isSelected = false).toneColor(MeeshyTheme.tokens.textPrimary)
    Text(text = title, color = ink, fontSize = MeeshyFontSize.footnote, fontWeight = FontWeight.SemiBold, maxLines = 1)
}

/** La courante d'hier : le choix n'est suivi d'un défilement que s'il a CHANGÉ. */
private class SelectionMemory<T>(var value: T?)
