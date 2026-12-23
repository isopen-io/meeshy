package me.meeshy.app.calls

import androidx.compose.ui.unit.Density
import me.meeshy.sdk.model.call.CallVignettePlacement
import me.meeshy.sdk.model.call.CallVignetteTier

/** La scène des porteurs de la vignette, à densité 1 : un écran de 320 × 640 où les px et les dp se confondent. */
internal fun callVignetteStage(
    tier: CallVignetteTier = CallVignetteTier.SMALL,
    reduceMotion: Boolean = true,
    dockAllowed: Boolean = true,
    onSizeTierChange: (CallVignetteTier) -> Unit = {},
    onPlaced: (CallVignettePlacement) -> Unit = {},
    onDock: (() -> Unit)? = {},
): CallVignetteStage = CallVignetteStage(
    density = Density(1f),
    containerWidth = 320f,
    containerHeight = 640f,
    dimensions = CallVignettePinch().dimensions(tier),
    tier = tier,
    reduceMotion = reduceMotion,
    dockAllowed = dockAllowed,
    onSizeTierChange = onSizeTierChange,
    onPlaced = onPlaced,
    onDock = onDock,
)
