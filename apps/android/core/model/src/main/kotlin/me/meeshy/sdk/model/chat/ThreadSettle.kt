package me.meeshy.sdk.model.chat

import kotlin.math.abs

/** Une rangée du fil telle que la liste l'a posée : son bord haut, compté vers le bas, et sa hauteur. */
public data class ThreadRowFrame(val key: String, val top: Float, val height: Float)

/** Ce qui déclenche une pose : le message qui arrive en temps réel, ou `null` quand seuls les drapeaux changent de porteur. */
public data class ThreadSettleTrigger(val arrival: String?)

/**
 * Une pose du fil, résolue : d'où part chaque rangée. À la part `fraction` de la durée
 * ([ThreadSettleCurve.DURATION_MILLIS]), [translation] dit de combien une rangée est encore loin de sa
 * place, [alpha] ce qu'elle laisse voir, et [traveled] ce qu'elle a déjà parcouru — ce dont un décor qui doit
 * rester SUR PLACE (les drapeaux qui s'effacent) se décale à rebours.
 */
public data class ThreadSettlePlan(
    val arrival: String?,
    val drop: Float,
    val shifts: Map<String, Float>,
    val fadesOnly: Boolean,
) {
    public fun translation(key: String, fraction: Float): Float = start(key) * (1f - ThreadSettleCurve.eased(fraction))

    public fun traveled(key: String, fraction: Float): Float = start(key) * ThreadSettleCurve.eased(fraction)

    public fun alpha(key: String, fraction: Float): Float = when {
        key != arrival -> 1f
        fadesOnly -> if (fraction.isNaN()) 1f else fraction.coerceIn(0f, 1f)
        else -> ThreadSettleCurve.reveal(fraction)
    }

    private fun start(key: String): Float = if (key == arrival) drop else shifts[key] ?: 0f

    public companion object {
        public val REST: ThreadSettlePlan = ThreadSettlePlan(arrival = null, drop = 0f, shifts = emptyMap(), fadesOnly = false)
    }
}

/**
 * La loi de la POSE (#25181) : un message envoyé ou reçu en temps réel part du bord bas du fil et se cale à
 * sa place d'un seul mouvement, sans rebond, pendant que les rangées qu'il déplace glissent de leur ancienne
 * place à la nouvelle sur la même durée et la même courbe. Un changement de porteur des drapeaux d'une
 * suite (Script, Focal) se joue de la même façon : seules les rangées réellement déplacées glissent.
 *
 * La liste pose ses rangées SANS animation ; la loi compare la géométrie d'avant et d'après et rend, par
 * rangée, le décalage dont elle repart. Sous animations réduites, rien ne se déplace : le message se fond.
 */
public object ThreadSettle {

    private const val REST_TOLERANCE = 0.5f

    public fun trigger(
        previousRows: List<String>?,
        rows: List<String>,
        previousCarriers: Set<String>,
        carriers: Set<String>,
        createdAtMillis: (String) -> Long?,
        nowMillis: Long,
        flatRows: Boolean,
    ): ThreadSettleTrigger? {
        val previous = previousRows?.toSet() ?: return null
        val arrival = MessageArrivalMotion.arrival(previous, rows, createdAtMillis, nowMillis)
        val teleports = flatRows && GroupFlagTeleport.moves(previous, rows, previousCarriers, carriers, arrival)
        if (arrival == null && !teleports) return null
        return ThreadSettleTrigger(arrival)
    }

    /**
     * La géométrie d'après est-elle celle de la pose ? Une arrivée se résout quand SA rangée est posée dans
     * la fenêtre ; un changement de porteur, dès que la liste a refait sa mise en page. Avant cela, rien ne
     * se déplace : résoudre trop tôt figerait la pose sur une géométrie qui n'a pas encore bougé.
     */
    public fun resolves(arrival: String?, after: List<ThreadRowFrame>, layoutChanged: Boolean): Boolean =
        if (arrival == null) layoutChanged else after.any { it.key == arrival }

    /** Le bord haut d'une rangée, compté vers le bas : un fil renversé compte ses décalages depuis le BAS. */
    public fun rowTop(offset: Int, size: Int, reverseLayout: Boolean): Float =
        if (reverseLayout) -(offset + size).toFloat() else offset.toFloat()

    public fun plan(
        before: List<ThreadRowFrame>,
        after: List<ThreadRowFrame>,
        arrival: String?,
        viewportHeight: Float,
        composerBand: Float,
        reduceMotion: Boolean,
    ): ThreadSettlePlan {
        val landing = arrival?.takeIf { key -> after.any { it.key == key } }
        if (reduceMotion) return ThreadSettlePlan(landing, drop = 0f, shifts = emptyMap(), fadesOnly = true)
        val viewport = viewportHeight.takeIf { it.isFinite() && it > 0f }
        val drop = after.firstOrNull { it.key == landing }?.let { drop(it.height, composerBand, viewport) } ?: 0f
        return ThreadSettlePlan(landing, drop, shifts(before, after, landing, viewport), fadesOnly = false)
    }

    private fun drop(rowHeight: Float, composerBand: Float, viewport: Float?): Float {
        if (!rowHeight.isFinite() || rowHeight <= 0f) return 0f
        val band = composerBand.takeIf { it.isFinite() && it > 0f } ?: 0f
        val travel = rowHeight + band
        return if (viewport == null) travel else minOf(travel, viewport / 2f)
    }

    private fun shifts(
        before: List<ThreadRowFrame>,
        after: List<ThreadRowFrame>,
        arrival: String?,
        viewport: Float?,
    ): Map<String, Float> {
        val formerTops = before.filter { it.top.isFinite() }.associate { it.key to it.top }
        val escorted = after.filter { it.key != arrival }
        val measured = escorted.map { row ->
            formerTops[row.key]?.takeIf { row.top.isFinite() }?.let { former -> bounded(former - row.top, viewport) }
        }
        return escorted.indices
            .associate { index -> escorted[index].key to (measured[index] ?: nearest(measured, index)) }
            .filterValues { abs(it) > REST_TOLERANCE }
    }

    private fun nearest(measured: List<Float?>, index: Int): Float =
        measured.indices
            .filter { measured[it] != null }
            .minByOrNull { abs(it - index) }
            ?.let { measured[it] }
            ?: 0f

    private fun bounded(shift: Float, viewport: Float?): Float =
        if (viewport == null) shift else shift.coerceIn(-viewport, viewport)
}
