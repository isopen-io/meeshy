package me.meeshy.sdk.model.fullscreen

import kotlin.math.PI
import kotlin.math.atan2
import kotlin.math.exp
import kotlin.math.sin
import kotlin.math.sqrt

/**
 * Le rebond d'une action flottante qui change d'état (cœur posé, son allumé) : UN ressort, lancé par
 * une impulsion, au lieu d'une montée chronométrée suivie d'une descente. [kick] rend la vitesse de
 * départ (en échelle par seconde) qui fait culminer un ressort `(response, damping)` à [PEAK].
 */
public object FullscreenActionBounce {

    public const val PEAK: Float = 1.18f

    public fun kick(response: Float, damping: Float, peak: Float = PEAK): Float {
        if (response <= 0f || damping <= 0f || damping >= 1f) return 0f
        val omega = 2.0 * PI / response
        val ratio = sqrt(1.0 - damping.toDouble() * damping)
        val damped = omega * ratio
        val summitPhase = atan2(ratio, damping.toDouble())
        val reach = exp(-damping * omega * (summitPhase / damped)) * sin(summitPhase) / damped
        return ((peak - 1f) / reach).toFloat()
    }
}
