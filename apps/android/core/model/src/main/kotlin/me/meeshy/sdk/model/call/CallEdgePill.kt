package me.meeshy.sdk.model.call

/**
 * #24472 — la pastille de bord : la vignette poussée contre un bord gauche ou droit devient une pastille 104×36 collée
 * à ce bord, qui glisse le long ; tirée hors du bord, elle redevient la vignette (iOS `CallEdgePill`). Lois pures, en dp.
 */
object CallEdgePill {
    const val WIDTH_DP = 104f
    const val HEIGHT_DP = 36f
    val CORNER_RADIUS_DP: Float get() = HEIGHT_DP / 2

    /** La course, au-delà du bord, qui change la vignette en pastille (iOS `pushCourse`, 28 pt). */
    const val PUSH_COURSE_DP = 28f

    /** La course, hors du bord, qui rend la vignette (iOS `pullOffCourse`, 72 pt). */
    const val PULL_OFF_COURSE_DP = 72f

    /** Un jet qui emmènerait la forme aussi loin décide sans forcer (iOS `flickCourse`). */
    const val FLICK_COURSE_DP = 160f

    enum class Edge { LEADING, TRAILING }

    data class Overshoot(val edge: Edge, val amount: Float)

    /** Le bord le plus proche et de combien la vignette le dépasse (0 tant qu'elle est dans l'écran). */
    fun overshoot(left: Float, width: Float, containerWidth: Float): Overshoot {
        val pastLeft = -left
        val pastRight = left + width - containerWidth
        return if (pastLeft > pastRight) Overshoot(Edge.LEADING, maxOf(pastLeft, 0f)) else Overshoot(Edge.TRAILING, maxOf(pastRight, 0f))
    }

    fun becomesPill(overshoot: Float, predictedOvershoot: Float): Boolean =
        overshoot >= PUSH_COURSE_DP || predictedOvershoot >= FLICK_COURSE_DP

    /** De combien le doigt écarte la pastille de son bord (0 vers le bord). */
    fun away(translationX: Float, edge: Edge): Float = when (edge) {
        Edge.LEADING -> maxOf(translationX, 0f)
        Edge.TRAILING -> maxOf(-translationX, 0f)
    }

    fun leavesEdge(away: Float, predictedAway: Float): Boolean =
        away >= PULL_OFF_COURSE_DP || predictedAway >= FLICK_COURSE_DP

    /** Le coin haut-gauche de la pastille collée à son bord, centrée sur [centerY], sans quitter la zone sûre. */
    fun topLeft(edge: Edge, centerY: Float, containerWidth: Float, containerHeight: Float, safeTop: Float = 0f, safeBottom: Float = 0f): Pair<Float, Float> {
        val lowest = containerHeight - safeBottom - HEIGHT_DP
        val top = (centerY - HEIGHT_DP / 2).coerceIn(safeTop, maxOf(lowest, safeTop))
        val x = if (edge == Edge.LEADING) 0f else containerWidth - WIDTH_DP
        return x to top
    }
}
