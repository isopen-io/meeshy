package me.meeshy.app.calls

import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import me.meeshy.sdk.model.call.CallVignetteSize
import me.meeshy.sdk.model.call.CallVignetteTier

/**
 * #26108 — le pincement de la vignette (#24472) : la progression en direct entre les paliers, `null` au repos. La
 * taille choisie reste à l'hôte ; le porteur ne garde que le geste en cours ([CallVignetteSize]).
 */
@Stable
internal class CallVignettePinch {
    var progress by mutableStateOf<Float?>(null)
        private set

    fun dimensions(tier: CallVignetteTier): CallVignetteSize.Dimensions =
        CallVignetteSize.interpolated(progress ?: tier.ordinal.toFloat())

    fun pinch(tier: CallVignetteTier, scale: Float) {
        progress = CallVignetteSize.progress(tier, scale)
    }

    /** Le lâcher : le palier où le geste se pose ; le pincement est fini. */
    fun commit(tier: CallVignetteTier, velocity: Float): CallVignetteTier =
        CallVignetteSize.nextTier(progress ?: tier.ordinal.toFloat(), velocity).also { drop() }

    fun drop() {
        progress = null
    }
}
