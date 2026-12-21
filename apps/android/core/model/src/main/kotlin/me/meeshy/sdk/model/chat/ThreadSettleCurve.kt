package me.meeshy.sdk.model.chat

import kotlin.math.roundToInt

/**
 * L'horloge et la courbe de la POSE d'un message dans le fil (#25181), jumelles d'iOS et du web : 0,42 s sur
 * `cubic-bezier(0.22, 1, 0.36, 1)`, qui n'a aucun point au-delà de 1 — tout se pose sans rebond. Les fondus
 * se comptent en part de la DURÉE, jamais de la course : ce qui paraît se révèle sur les 40 premiers %, ce
 * qui part s'efface sur les 40 premiers %, et ce qui le remplace attend les 40 derniers %.
 */
public object ThreadSettleCurve {

    public const val DURATION_MILLIS: Int = 420

    public const val FADE_SHARE: Float = 0.4f

    public const val X1: Float = 0.22f
    public const val Y1: Float = 1f
    public const val X2: Float = 0.36f
    public const val Y2: Float = 1f

    public val LEAVE_MILLIS: Int = (DURATION_MILLIS * FADE_SHARE).roundToInt()

    public val APPEAR_MILLIS: Int = LEAVE_MILLIS

    public val APPEAR_DELAY_MILLIS: Int = DURATION_MILLIS - APPEAR_MILLIS

    private const val SOLVER_STEPS = 24

    /** L'avancement de la course à la part [fraction] de la durée. Hors bornes, la course est finie ou pas commencée. */
    public fun eased(fraction: Float): Float {
        if (fraction.isNaN() || fraction >= 1f) return 1f
        if (fraction <= 0f) return 0f
        val t = (0 until SOLVER_STEPS).fold(0f to 1f) { (low, high), _ ->
            val mid = (low + high) / 2f
            if (bezier(mid, X1, X2) < fraction) mid to high else low to mid
        }.let { (low, high) -> (low + high) / 2f }
        return bezier(t, Y1, Y2).coerceIn(0f, 1f)
    }

    public fun reveal(fraction: Float): Float = share(fraction / FADE_SHARE)

    public fun leave(fraction: Float): Float = 1f - reveal(fraction)

    public fun appear(fraction: Float): Float = share((fraction - (1f - FADE_SHARE)) / FADE_SHARE)

    private fun share(value: Float): Float = if (value.isNaN()) 1f else value.coerceIn(0f, 1f)

    private fun bezier(t: Float, p1: Float, p2: Float): Float {
        val u = 1f - t
        return 3f * u * u * t * p1 + 3f * u * t * t * p2 + t * t * t
    }
}
