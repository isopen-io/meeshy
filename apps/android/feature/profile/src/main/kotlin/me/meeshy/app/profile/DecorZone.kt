package me.meeshy.app.profile

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshyRadius
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme

/** Trois rangées au plus (#25988, miroir iOS) : au-delà, la zone défile pour elle-même et la section suivante reste à portée. */
internal object DecorZoneLayout {
    const val MAX_ROWS: Int = 3

    fun columns(width: Float, tile: Float, spacing: Float): Int =
        ((width + spacing) / (tile + spacing)).toInt().coerceAtLeast(1)

    fun rows(itemCount: Int, columns: Int): Int = (itemCount + columns - 1) / columns

    /** La hauteur montrée d'une grille de rangées égales, haute de [contentHeight] en entier. */
    fun visibleHeight(contentHeight: Float, rows: Int, spacing: Float): Float {
        if (rows <= MAX_ROWS) return contentHeight
        val row = (contentHeight - spacing * (rows - 1)) / rows
        return row * MAX_ROWS + spacing * (MAX_ROWS - 1)
    }
}

/**
 * La grille de choix d'une section : un fond teinté et un liseré la détachent de la feuille.
 * [columns] rend le nombre de colonnes pour une largeur en pixels ; [estimatedRow] vaut avant la première mesure.
 */
@Composable
internal fun DecorZone(
    itemCount: Int,
    estimatedRow: Dp,
    testTag: String,
    columns: (widthPx: Float) -> Int,
    content: @Composable () -> Unit,
) {
    var grid by remember { mutableStateOf(IntSize.Zero) }
    val density = LocalDensity.current
    val height = with(density) {
        if (grid.height == 0) {
            estimatedRow * DecorZoneLayout.MAX_ROWS
        } else {
            val spacing = MeeshySpacing.md.toPx()
            val rows = DecorZoneLayout.rows(itemCount, columns(grid.width.toFloat()))
            DecorZoneLayout.visibleHeight(grid.height.toFloat(), rows, spacing).toDp()
        }
    }
    val shape = RoundedCornerShape(MeeshyRadius.lg)
    Box(
        Modifier
            .fillMaxWidth()
            .testTag(testTag)
            .height(height + MeeshySpacing.sm * 2)
            .clip(shape)
            .background(MeeshyPalette.Indigo500.copy(alpha = if (MeeshyTheme.isDark) 0.18f else 0.08f))
            .border(1.dp, MeeshyPalette.Indigo500.copy(alpha = 0.3f), shape)
            .verticalScroll(rememberScrollState())
            .padding(MeeshySpacing.sm),
    ) {
        Box(Modifier.fillMaxWidth().onSizeChanged { grid = it }) { content() }
    }
}
