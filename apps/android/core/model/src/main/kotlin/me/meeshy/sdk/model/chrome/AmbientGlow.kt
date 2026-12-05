package me.meeshy.sdk.model.chrome

public enum class AmbientGlowRendering { Blurred, RadialFade }

public data class AmbientGlowStop(val fraction: Float, val alpha: Float)

public fun resolveAmbientGlowRendering(sdkInt: Int): AmbientGlowRendering = TODO()

public object AmbientGlowProfile {
    public fun outerRadius(discRadius: Float, blurRadius: Float): Float = TODO()
    public fun alphaAt(distance: Float, discRadius: Float, blurRadius: Float): Float = TODO()
    public fun stops(discRadius: Float, blurRadius: Float): List<AmbientGlowStop> = TODO()
}
