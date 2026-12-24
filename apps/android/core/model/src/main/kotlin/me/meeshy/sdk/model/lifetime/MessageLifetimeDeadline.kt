package me.meeshy.sdk.model.lifetime

import me.meeshy.sdk.model.ApiMessage
import me.meeshy.sdk.model.isoToEpochMillisOrNull
import me.meeshy.sdk.model.sync.ServedEdit

/**
 * L'INSTANT OÙ UN MESSAGE QUITTE CET APPAREIL (#26334).
 *
 * Sa durée de vie a une échéance COMMUNE, que la passerelle sert (`lifetimeEndsAt`). En privé elle ne court que d'une
 * réception : tant que la passerelle ne l'a pas dite, l'appareil la compte lui-même, pour que le message parte à l'heure
 * hors ligne aussi. La flamme (`expiresAt`) est une autre échéance, la première des deux gagne.
 */
object MessageLifetimeDeadline {

    /**
     * L'instant où [message] part, `null` quand rien ne le borne. [counted] est le décompte de l'appareil ([countedFrom]),
     * ignoré dès que l'échéance commune est connue.
     */
    fun leavesAt(message: ApiMessage, counted: Long? = null): Long? =
        listOfNotNull(flameOf(message), commonEnd(message) ?: counted?.takeIf { isAwaited(message) }).minOrNull()

    /**
     * L'échéance d'un message REÇU ici à [receivedAtMillis], tant que la passerelle ne sert pas la sienne ; `null` pour le
     * mien, qui attend que l'autre le reçoive, et quand on ne sait pas qui lit.
     */
    fun countedFrom(message: ApiMessage, readerId: String?, receivedAtMillis: Long): Long? {
        val span = spanOf(message) ?: return null
        if (!isAwaited(message) || readerId.isNullOrBlank() || message.isFrom(readerId)) return null
        return receivedAtMillis + span
    }

    /** Une version déjà comptée garde son décompte ; une ligne que la passerelle vient de réécrire repart de zéro. */
    fun keepsCount(held: ApiMessage, next: ApiMessage): Boolean =
        isAwaited(held) && held.lifetimeSeconds == next.lifetimeSeconds &&
            (!ServedEdit.isCompletedInPlace(next) || held.updatedAt == next.updatedAt)

    /** [message], dont la ligne partait à [leftAtMillis], est arrivé au bout de sa durée de vie, et non de sa flamme. */
    fun hasEnded(message: ApiMessage, leftAtMillis: Long?, nowMillis: Long): Boolean {
        if (spanOf(message) == null || leftAtMillis == null || leftAtMillis > nowMillis) return false
        val flame = flameOf(message) ?: return true
        return leftAtMillis < flame
    }

    /** [message], annoncé expiré à [nowMillis], est-il au bout de sa durée de vie ? Une flamme déjà échue garde son propre départ. */
    fun endsWhenAnnounced(message: ApiMessage, nowMillis: Long): Boolean {
        if (spanOf(message) == null) return false
        val flame = flameOf(message) ?: return true
        return flame > nowMillis
    }

    private fun isAwaited(message: ApiMessage): Boolean = spanOf(message) != null && commonEnd(message) == null

    /** L'échéance servie ; à défaut, la réception que la passerelle date déjà fait courir la durée. */
    private fun commonEnd(message: ApiMessage): Long? {
        val span = spanOf(message) ?: return null
        return isoToEpochMillisOrNull(message.lifetimeEndsAt)
            ?: isoToEpochMillisOrNull(message.deliveredToAllAt)?.plus(span)
    }

    private fun flameOf(message: ApiMessage): Long? = isoToEpochMillisOrNull(message.expiresAt)

    private fun spanOf(message: ApiMessage): Long? = message.lifetimeSeconds?.takeIf { it > 0 }?.times(MILLIS_PER_SECOND)

    private fun ApiMessage.isFrom(userId: String): Boolean =
        senderId == userId || sender?.id == userId || sender?.resolvedUserId == userId

    private const val MILLIS_PER_SECOND = 1_000L
}
