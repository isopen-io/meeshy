package me.meeshy.app.calls

import androidx.compose.runtime.Composable
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.CustomAccessibilityAction
import me.meeshy.feature.calls.R
import me.meeshy.sdk.model.call.CallVignetteSize
import me.meeshy.sdk.model.call.CallVignetteTier

internal fun callVignetteTierLabel(tier: CallVignetteTier): Int = when (tier) {
    CallVignetteTier.SMALL -> R.string.call_vignette_size_small
    CallVignetteTier.MEDIUM -> R.string.call_vignette_size_medium
    CallVignetteTier.LARGE -> R.string.call_vignette_size_large
}

/**
 * #24472 — le réglage de taille de la vignette pour TalkBack (iOS `accessibilityAdjustableAction`) : « Agrandir » et
 * « Réduire », chacun absent à sa borne, si bien qu'aucune action n'est proposée sans effet.
 */
@Composable
internal fun callVignetteSizeActions(tier: CallVignetteTier, onStep: (CallVignetteTier) -> Unit): List<CustomAccessibilityAction> {
    val grow = stringResource(R.string.call_vignette_size_grow)
    val shrink = stringResource(R.string.call_vignette_size_shrink)
    return listOfNotNull(
        CallVignetteSize.stepped(tier, increment = true)?.let { next ->
            CustomAccessibilityAction(grow) { onStep(next); true }
        },
        CallVignetteSize.stepped(tier, increment = false)?.let { previous ->
            CustomAccessibilityAction(shrink) { onStep(previous); true }
        },
    )
}
