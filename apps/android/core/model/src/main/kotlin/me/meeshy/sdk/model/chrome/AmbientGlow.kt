package me.meeshy.sdk.model.chrome

import kotlin.math.abs
import kotlin.math.exp
import kotlin.math.sqrt

/** Rendu effectif d'un halo de décor (orbes du fond, halos du Flux). */
public enum class AmbientGlowRendering {
    /** Disque plein flouté par le système (API 31+), comme le `blur(radius:)` d'iOS. */
    Blurred,

    /** Dégradé radial qui s'éteint vers le transparent : `Modifier.blur` ne fait rien sous l'API 31. */
    RadialFade,
}

/** Un palier du dégradé : sa position (0 = centre, 1 = bord extérieur) et le facteur d'opacité de la couleur. */
public data class AmbientGlowStop(val fraction: Float, val alpha: Float)

/**
 * Règle unique du rendu d'un halo. Sous l'API 31, un disque à flouter resterait un disque à bord net : on
 * peint directement le profil qu'aurait le disque flouté.
 */
public fun resolveAmbientGlowRendering(sdkInt: Int): AmbientGlowRendering =
    if (sdkInt >= GLASS_BLUR_MIN_SDK) AmbientGlowRendering.Blurred else AmbientGlowRendering.RadialFade

/**
 * Le profil radial d'un disque de rayon `discRadius` flouté d'un rayon `blurRadius` : la convention de rayon
 * du flou système (sigma = 0,57735 × rayon + 0,5), et l'intensité Φ((R − r) / sigma) — mi-opacité sur le
 * bord du disque d'origine, débord de trois sigmas comme un flou non borné.
 */
public object AmbientGlowProfile {
    private const val STOP_COUNT = 16
    private const val SPREAD_SIGMAS = 3f

    public fun outerRadius(discRadius: Float, blurRadius: Float): Float =
        discRadius + SPREAD_SIGMAS * sigmaFor(blurRadius)

    public fun alphaAt(distance: Float, discRadius: Float, blurRadius: Float): Float =
        normalCdf((discRadius - distance) / sigmaFor(blurRadius))

    public fun stops(discRadius: Float, blurRadius: Float): List<AmbientGlowStop> {
        val outer = outerRadius(discRadius, blurRadius)
        val last = STOP_COUNT - 1
        return (0..last).map { index ->
            val fraction = index.toFloat() / last
            val alpha = if (index == last) 0f else alphaAt(fraction * outer, discRadius, blurRadius)
            AmbientGlowStop(fraction = fraction, alpha = alpha)
        }
    }

    private fun sigmaFor(blurRadius: Float): Float = 0.57735f * blurRadius + 0.5f

    private fun normalCdf(z: Float): Float = 0.5f * (1f + erf(z / sqrt(2f)))

    private fun erf(x: Float): Float {
        val t = 1f / (1f + 0.3275911f * abs(x))
        val poly = t * (0.254829592f + t * (-0.284496736f + t * (1.421413741f + t * (-1.453152027f + t * 1.061405429f))))
        val magnitude = 1f - poly * exp(-x * x)
        return if (x < 0f) -magnitude else magnitude
    }
}
