package me.meeshy.ui.layout

import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.unit.Dp

/**
 * Une colonne espacée comme SwiftUI `VStack(spacing:)` : un enfant qui ne dessine rien (hauteur nulle) ne reçoit aucun
 * intervalle. `Arrangement.spacedBy` en pose un entre CHAQUE enfant, et une colonne d'outils qui se taisent hors épisode
 * (fiche d'une personne) empilait ses intervalles vides — un grand blanc que l'iOS n'a pas.
 */
@Composable
public fun VisibleSpacedColumn(space: Dp, modifier: Modifier = Modifier, content: @Composable () -> Unit) {
    Layout(content = content, modifier = modifier) { measurables, constraints ->
        val placeables = measurables.map { it.measure(constraints.copy(minWidth = 0, minHeight = 0)) }
        val placement = VisibleSpacing.place(placeables.map { it.height }.toIntArray(), gap = space.roundToPx())
        val width = placeables.maxOfOrNull { it.width }?.coerceAtLeast(constraints.minWidth) ?: constraints.minWidth
        layout(width, placement.total.coerceIn(constraints.minHeight, constraints.maxHeight)) {
            placeables.forEachIndexed { index, placeable -> placeable.placeRelative(0, placement.tops[index]) }
        }
    }
}

/** Le calcul pur de [VisibleSpacedColumn] : un intervalle avant chaque enfant visible qui en suit un autre. */
public object VisibleSpacing {
    public data class Placement(val tops: List<Int>, val total: Int)

    public fun place(heights: IntArray, gap: Int): Placement {
        val tops = ArrayList<Int>(heights.size)
        var cursor = 0
        var seenVisible = false
        heights.forEach { height ->
            if (height > 0 && seenVisible) cursor += gap
            tops += cursor
            if (height > 0) {
                cursor += height
                seenVisible = true
            }
        }
        return Placement(tops, cursor)
    }
}
