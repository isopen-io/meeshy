package me.meeshy.app.calls

import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import me.meeshy.sdk.model.call.CallReducedForm
import me.meeshy.sdk.model.call.CallVignetteGlide
import me.meeshy.sdk.model.call.CallVignettePlacement
import me.meeshy.sdk.model.call.CallVignetteSize
import me.meeshy.sdk.model.call.CallVignetteTier

/**
 * #26108 — ce que l'écran et l'hôte offrent à la vignette à la composition du moment : la zone sûre en px, la taille
 * montrée et ce que le lâcher peut dire. Les porteurs d'état des gestes la lisent au moment du geste, jamais avant.
 */
internal data class CallVignetteStage(
    val density: Density,
    val containerWidth: Float,
    val containerHeight: Float,
    val dimensions: CallVignetteSize.Dimensions,
    val tier: CallVignetteTier,
    val reduceMotion: Boolean,
    val dockAllowed: Boolean,
    val onSizeTierChange: (CallVignetteTier) -> Unit,
    val onPlaced: (CallVignettePlacement) -> Unit,
    val onDock: (() -> Unit)?,
) {
    val widthDp: Float get() = with(density) { containerWidth.toDp().value }
    val heightDp: Float get() = with(density) { containerHeight.toDp().value }

    /** Les bornes du repos : sous la bande de l'en-tête (#24299), à la marge des bords. */
    val bounds: CallVignetteGlide.Bounds
        get() = with(density) {
            CallVignetteGlide.bounds(
                containerWidth = containerWidth,
                containerHeight = containerHeight,
                width = dimensions.width.dp.toPx(),
                height = dimensions.height.dp.toPx(),
                margin = CallVignetteSize.EDGE_MARGIN_DP.dp.toPx(),
                headerBand = CallReducedForm.DOCK_ZONE_DP.dp.toPx(),
            )
        }

    val maxGlide: Float get() = with(density) { CallVignetteGlide.MAX_GLIDE_DP.dp.toPx() }
}
