package me.meeshy.sdk.model.call

/** Les quatre rayons de la forme qui va de la vignette à la pilule de bord, en dp (physiques : gauche et droite). */
data class CallEdgeCorners(val topLeft: Float, val topRight: Float, val bottomRight: Float, val bottomLeft: Float)

/**
 * #24349 — la pilule de bord : la vignette poussée contre un bord gauche ou droit devient une pilule 104×36 collée à ce
 * bord, qui porte le réseau et la durée, glisse le long du bord, et redevient la vignette tirée hors du bord (iOS
 * `CallEdgePill`, mêmes valeurs). Les deux passages suivent le doigt (0 = la vignette, 1 = la pilule). Lois pures, en dp.
 */
object CallEdgePill {
    const val WIDTH_DP = 104f
    const val HEIGHT_DP = 36f
    const val CORNER_RADIUS_DP = HEIGHT_DP / 2

    /** La course, au-delà du bord, qui change la vignette en pilule (iOS `pushCourse`). */
    const val PUSH_COURSE_DP = 28f

    /** La course, hors du bord, qui rend la vignette (iOS `pullOffCourse`). */
    const val PULL_OFF_COURSE_DP = 72f

    /** Un jet qui emmènerait la forme aussi loin décide sans forcer (iOS `flickCourse`). */
    const val FLICK_COURSE_DP = 160f

    /** La part du morphe que le doigt porte ; le ressort du lâcher joue le reste (iOS `fingerShare`). */
    const val FINGER_SHARE = 0.5f

    enum class Edge { LEADING, TRAILING }

    data class Overshoot(val edge: Edge, val amount: Float)

    /** Le bord le plus proche et de combien la vignette le dépasse (0 tant qu'elle est dans l'écran). */
    fun overshoot(left: Float, width: Float, containerWidth: Float): Overshoot {
        val pastLeft = -left
        val pastRight = left + width - containerWidth
        return if (pastLeft > pastRight) Overshoot(Edge.LEADING, maxOf(pastLeft, 0f)) else Overshoot(Edge.TRAILING, maxOf(pastRight, 0f))
    }

    fun pushProgress(overshoot: Float): Float = clamped(overshoot / PUSH_COURSE_DP) * FINGER_SHARE

    fun becomesPill(overshoot: Float, predictedOvershoot: Float): Boolean =
        overshoot >= PUSH_COURSE_DP || predictedOvershoot >= FLICK_COURSE_DP

    /**
     * Le bord où la vignette se range au lâcher, ou `null` : le bord qu'elle dépasse, sinon celui vers lequel elle est
     * jetée ([predicted], là où l'élan l'emmènerait). Un jet vers l'autre bord ne compte pas pour celui qu'elle dépasse.
     */
    fun entry(now: Overshoot, predicted: Overshoot): Edge? {
        val side = if (now.amount > 0f) now.edge else predicted.edge
        val flicked = if (predicted.edge == side) predicted.amount else 0f
        return side.takeIf { becomesPill(now.amount, flicked) }
    }

    /** La pilule collée à son bord, centrée sur [centerY], sans quitter la zone sûre. */
    fun frame(
        edge: Edge,
        centerY: Float,
        containerWidth: Float,
        containerHeight: Float,
        safeTop: Float = 0f,
        safeBottom: Float = 0f,
    ): DockRect {
        val lowest = containerHeight - safeBottom - HEIGHT_DP
        val top = (centerY - HEIGHT_DP / 2).coerceIn(safeTop, maxOf(lowest, safeTop))
        val x = if (edge == Edge.LEADING) 0f else containerWidth - WIDTH_DP
        return DockRect(x, top, WIDTH_DP, HEIGHT_DP)
    }

    /** De combien le doigt écarte la pilule de son bord (0 vers le bord). */
    fun away(translationX: Float, edge: Edge): Float = when (edge) {
        Edge.LEADING -> maxOf(translationX, 0f)
        Edge.TRAILING -> maxOf(-translationX, 0f)
    }

    fun pullOffProgress(away: Float): Float = clamped(away / PULL_OFF_COURSE_DP) * FINGER_SHARE

    fun leavesEdge(away: Float, predictedAway: Float): Boolean =
        away >= PULL_OFF_COURSE_DP || predictedAway >= FLICK_COURSE_DP

    /** Un onglet collé au bord : chaque coin va du rayon de la vignette au sien, 0 côté écran, rond côté intérieur. */
    fun corners(edge: Edge, vignetteRadius: Float, progress: Float): CallEdgeCorners {
        val p = clamped(progress)
        val outer = vignetteRadius * (1 - p)
        val inner = vignetteRadius + (CORNER_RADIUS_DP - vignetteRadius) * p
        return when (edge) {
            Edge.LEADING -> CallEdgeCorners(topLeft = outer, topRight = inner, bottomRight = inner, bottomLeft = outer)
            Edge.TRAILING -> CallEdgeCorners(topLeft = inner, topRight = outer, bottomRight = outer, bottomLeft = inner)
        }
    }

    /** La forme du moment entre la vignette (0) et la pilule (1). */
    fun pose(vignette: DockRect, pill: DockRect, progress: Float): DockRect = CallDockMorph.frame(vignette, pill, progress)

    private fun clamped(value: Float): Float = value.coerceIn(0f, 1f)
}
