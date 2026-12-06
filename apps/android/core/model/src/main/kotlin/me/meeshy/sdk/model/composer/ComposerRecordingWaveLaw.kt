package me.meeshy.sdk.model.composer

import kotlin.math.floor
import kotlin.math.max
import kotlin.math.min

/**
 * L'onde d'une prise vocale, sur toute la largeur de la plaque (iOS `ComposerRecordingWaveLaw`, #21961).
 * Loi pure : combien de barres tiennent, quel niveau chacune lit dans les échantillons du micro, et quelle
 * hauteur elle prend.
 */
object ComposerRecordingWaveLaw {
    const val BAR_WIDTH_DP: Float = 3f
    const val BAR_SPACING_DP: Float = 3f
    const val FLOOR_HEIGHT_DP: Float = 4f
    const val PLATE_HEIGHT_DP: Float = 72f

    fun barCount(widthDp: Float): Int = max(1, ((widthDp + BAR_SPACING_DP) / (BAR_WIDTH_DP + BAR_SPACING_DP)).toInt())

    /** Les échantillons s'interpolent sur les barres, le plus ancien à gauche, bornés à 0…1. */
    fun level(index: Int, barCount: Int, levels: List<Float>): Float {
        val first = levels.firstOrNull() ?: return 0f
        if (levels.size <= 1 || barCount <= 1) return clamped(first)
        val position = index.toDouble() * (levels.size - 1) / (barCount - 1)
        val low = floor(position).toInt().coerceIn(0, levels.size - 1)
        val high = min(low + 1, levels.size - 1)
        val share = (position - low).toFloat()
        return clamped(levels[low] * (1 - share) + levels[high] * share)
    }

    fun barHeight(level: Float, maxHeightDp: Float): Float {
        val floorHeight = min(FLOOR_HEIGHT_DP, maxHeightDp)
        return floorHeight + (maxHeightDp - floorHeight) * clamped(level)
    }

    private fun clamped(level: Float): Float = level.coerceIn(0f, 1f)
}
