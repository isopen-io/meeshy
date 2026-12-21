package me.meeshy.sdk.model.call

/**
 * #24472 — les trois tailles de la vignette d'appel réduite, réglées par pincement ou par l'action TalkBack (iOS
 * `CallBubbleSizeTier` + `CallBubbleGestureResolver`). L'ordre des cas est l'ordre d'agrandissement : [ordinal] sert
 * d'axe de progression continue pendant le pincement. Lois pures, en dp.
 */
enum class CallVignetteTier { SMALL, MEDIUM, LARGE }

object CallVignetteSize {
    /** Rayon de coin, le même aux trois tailles (iOS `rectangleCornerRadius`). */
    const val CORNER_RADIUS_DP = 20f

    /** Marge entre la vignette et le bord de la zone sûre (iOS `bubbleEdgeMargin`). */
    const val EDGE_MARGIN_DP = 20f

    /** Un delta d'échelle de 0,25 parcourt une taille pleine (iOS `magnificationSensitivity`). */
    const val MAGNIFICATION_SENSITIVITY = 4f

    /** Au-delà de cette vitesse (tailles/s), le lâcher biaise d'une demi-taille dans le sens du geste. */
    const val TIER_VELOCITY_THRESHOLD = 1.5f

    data class Dimensions(val width: Float, val height: Float)

    private val MAX_PROGRESS = (CallVignetteTier.values().size - 1).toFloat()

    /** Ratio 9:16 aux trois paliers : 90×160, 120×213, 160×284 (iOS `size(for:)`). */
    fun dimensions(tier: CallVignetteTier): Dimensions = when (tier) {
        CallVignetteTier.SMALL -> Dimensions(90f, 160f)
        CallVignetteTier.MEDIUM -> Dimensions(120f, 213f)
        CallVignetteTier.LARGE -> Dimensions(160f, 284f)
    }

    /** Taille interpolée pour une progression continue 0..2, bornée : alimente le morphe en direct du pincement. */
    fun interpolated(progress: Float): Dimensions {
        val clamped = progress.coerceIn(0f, MAX_PROGRESS)
        val lower = clamped.toInt()
        val upper = minOf(lower + 1, MAX_PROGRESS.toInt())
        val fraction = clamped - lower
        val from = dimensions(CallVignetteTier.values()[lower])
        val to = dimensions(CallVignetteTier.values()[upper])
        return Dimensions(
            width = from.width + (to.width - from.width) * fraction,
            height = from.height + (to.height - from.height) * fraction,
        )
    }

    /** Progression continue d'un pincement en cours, ancrée sur la taille de départ ; `scale == 1` la laisse en place. */
    fun progress(startingTier: CallVignetteTier, scale: Float): Float =
        (startingTier.ordinal + (scale - 1f) * MAGNIFICATION_SENSITIVITY).coerceIn(0f, MAX_PROGRESS)

    /** La taille où se pose le lâcher : la plus proche, biaisée d'une demi-taille si le geste était vif. */
    fun nextTier(progress: Float, velocity: Float): CallVignetteTier {
        val bias = when {
            velocity > TIER_VELOCITY_THRESHOLD -> 0.5f
            velocity < -TIER_VELOCITY_THRESHOLD -> -0.5f
            else -> 0f
        }
        val biased = (progress.coerceIn(0f, MAX_PROGRESS) + bias).coerceIn(0f, MAX_PROGRESS)
        return CallVignetteTier.values()[Math.round(biased)]
    }

    /** L'action TalkBack « Agrandir » / « Réduire » : une taille de plus ou de moins, sans dépasser les bornes. */
    fun stepped(tier: CallVignetteTier, increment: Boolean): CallVignetteTier? =
        CallVignetteTier.values().getOrNull(tier.ordinal + if (increment) 1 else -1)
}
