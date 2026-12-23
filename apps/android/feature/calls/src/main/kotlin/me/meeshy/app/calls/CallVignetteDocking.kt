package me.meeshy.app.calls

import me.meeshy.sdk.model.call.CallDockMorph
import me.meeshy.sdk.model.call.CallReducedForm
import me.meeshy.sdk.model.call.CallVignetteRelease
import me.meeshy.sdk.model.call.DockRect
import me.meeshy.ui.theme.MeeshySpacing

/** Où la vignette poussée se montre ([shownTopDp]) et combien elle est déjà le bandeau ([dockProgress]). */
data class CallVignettePush(val shownTopDp: Float, val dockProgress: Float)

/**
 * #24160 — le glissé de la vignette vers le bandeau du haut, lu en dp depuis le haut de la zone sûre (iOS `CallBubbleView`
 * sur [CallReducedForm]) : la vignette suit le doigt jusqu'au bord, résiste au-delà, et la poussée forcée en fait le bandeau.
 */
object CallVignetteDocking {

    /** [fingerTopDp] : le haut de la vignette sous le doigt ; [startTopDp] : son haut au départ du glissé. */
    fun push(fingerTopDp: Float, startTopDp: Float, dockAllowed: Boolean): CallVignettePush {
        if (!dockAllowed) return CallVignettePush(shownTopDp = fingerTopDp, dockProgress = 0f)
        val translation = CallReducedForm.elasticVerticalTranslation(fingerTopDp - startTopDp, room = startTopDp)
        return CallVignettePush(shownTopDp = startTopDp + translation, dockProgress = CallReducedForm.dockProgress(fingerTopDp))
    }

    /** Le lâcher : une poussée forcée au-delà du bord, ou un jet franc vers le haut, en fait le bandeau ; un pincement jamais. */
    fun docks(fingerTopDp: Float, velocityYDp: Float, dockAllowed: Boolean, pinched: Boolean): Boolean {
        if (!dockAllowed || pinched) return false
        val predicted = fingerTopDp + velocityYDp * CallInAppBannerRule.FLICK_HORIZON_SECONDS
        return CallReducedForm.vignetteRelease(fingerTopDp, predicted) == CallVignetteRelease.Dock
    }

    /** Le cadre de la forme intermédiaire, visant le bandeau mesuré (sinon attendu) ; `null` au repos. */
    fun morphFrame(vignette: DockRect, containerWidthDp: Float, bandHeightDp: Float?, progress: Float): DockRect? {
        if (progress <= 0f) return null
        val band = DockRect(
            x = MeeshySpacing.md.value,
            y = MeeshySpacing.xs.value,
            width = containerWidthDp - MeeshySpacing.md.value * 2,
            height = bandHeightDp ?: CallBandGeometry.FALLBACK_HEIGHT_DP,
        )
        return CallDockMorph.frame(vignette, band, progress)
    }
}
