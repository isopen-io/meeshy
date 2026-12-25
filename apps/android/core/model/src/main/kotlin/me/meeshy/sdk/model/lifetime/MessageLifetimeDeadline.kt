package me.meeshy.sdk.model.lifetime

import me.meeshy.sdk.model.ApiMessage
import me.meeshy.sdk.model.MessageEffectFlags
import me.meeshy.sdk.model.isoToEpochMillisOrNull
import me.meeshy.sdk.model.sync.ServedEdit

/**
 * L'INSTANT OÙ UN MESSAGE QUITTE CET APPAREIL (#26334).
 *
 * Sa durée de vie a une échéance COMMUNE, que la passerelle sert (`lifetimeEndsAt`). Nulle, elle veut dire « en attente »
 * ou « pas pour ce lecteur ». Un message REÇU est alors compté d'ici, pour partir à l'heure hors ligne aussi. Le mien et une
 * ligne de la passerelle attendent la date servie ou l'annonce, jamais une estimation. La flamme (`expiresAt`) est une autre
 * échéance, la première des deux gagne.
 */
object MessageLifetimeDeadline {

    /**
     * L'instant où [message] part, `null` quand rien ne le borne. [counted] est le décompte de l'appareil ([countedFrom]),
     * ignoré dès que l'échéance commune est connue.
     */
    fun leavesAt(message: ApiMessage, counted: Long? = null): Long? =
        listOfNotNull(flameOf(message), commonEnd(message) ?: counted?.takeIf { isAwaited(message) }).minOrNull()

    /** L'échéance d'un message REÇU ici à [receivedAtMillis], tant que la passerelle ne sert pas la sienne ; `null` sans lecteur connu. */
    fun countedFrom(message: ApiMessage, readerId: String?, receivedAtMillis: Long): Long? {
        val span = spanOf(message) ?: return null
        if (!isAwaited(message) || readerId.isNullOrBlank() || message.isFrom(readerId)) return null
        return receivedAtMillis + span
    }

    /** Une version déjà comptée garde son décompte tant que sa durée ne change pas. */
    fun keepsCount(held: ApiMessage, next: ApiMessage): Boolean = isAwaited(held) && held.lifetimeSeconds == next.lifetimeSeconds

    /** [message], dont la ligne partait à [leftAtMillis], est arrivé au bout de sa durée de vie, et non de sa flamme. */
    fun hasEnded(message: ApiMessage, leftAtMillis: Long?, nowMillis: Long): Boolean {
        if (spanOf(message) == null || leftAtMillis == null || leftAtMillis > nowMillis) return false
        val flame = flameOf(message) ?: return true
        return leftAtMillis < flame
    }

    /**
     * [message], annoncé expiré à [nowMillis], est-il au bout de sa durée de vie ? Sans flamme, toujours, même quand rien ici
     * ne dit sa durée. Une flamme garde son propre départ, sauf si la durée de vie est sue passée avant elle.
     */
    fun endsWhenAnnounced(message: ApiMessage, nowMillis: Long): Boolean {
        if (!burns(message)) return true
        if (spanOf(message) == null) return false
        val flame = flameOf(message) ?: return commonEnd(message)?.let { it <= nowMillis } == true
        return flame > nowMillis
    }

    private fun isAwaited(message: ApiMessage): Boolean =
        spanOf(message) != null && commonEnd(message) == null && !ServedEdit.isCompletedInPlace(message)

    private fun commonEnd(message: ApiMessage): Long? =
        if (spanOf(message) == null) null else isoToEpochMillisOrNull(message.lifetimeEndsAt)

    /** Une flamme en promet le départ, que sa date soit connue ici ou non. */
    private fun burns(message: ApiMessage): Boolean =
        message.expiresAt != null || message.ephemeralDuration != null || (message.effectFlags ?: 0).toLong() and FLAME != 0L

    private fun flameOf(message: ApiMessage): Long? = isoToEpochMillisOrNull(message.expiresAt)

    private fun spanOf(message: ApiMessage): Long? = message.lifetimeSeconds?.takeIf { it > 0 }?.times(MILLIS_PER_SECOND)

    private fun ApiMessage.isFrom(userId: String): Boolean =
        senderId == userId || sender?.id == userId || sender?.resolvedUserId == userId

    private const val MILLIS_PER_SECOND = 1_000L
    private const val FLAME = MessageEffectFlags.EPHEMERAL or MessageEffectFlags.EPHEMERAL_AFTER_READ
}
