package me.meeshy.core.kernel.service

import java.time.Instant
import java.time.ZonedDateTime
import java.time.format.DateTimeFormatter
import java.time.format.DateTimeParseException
import kotlin.math.abs

/**
 * **L'heure du Kernel est celle du SERVEUR** (#24587, miroir de `KernelServerClock` d'iOS). Une échéance servie se traduit en
 * heure de l'APPAREIL à l'arrivée, d'après l'en-tête `Date` de la même réponse : le compte à rebours et les comparaisons
 * restent justes sur un appareil mal réglé.
 */
internal object KernelServerClock {

    /** En deçà, l'écart n'est que le trajet et l'arrondi à la seconde. */
    private const val TOLERANCE_MS = 5_000L

    /** L'avance de l'appareil sur le serveur ; nulle sans en-tête lisible. */
    fun leadMs(header: String?, now: Long): Long {
        val served = header?.let { parsed { ZonedDateTime.parse(it, DateTimeFormatter.RFC_1123_DATE_TIME).toInstant() } } ?: return 0
        val lead = now - served.toEpochMilli()
        return if (abs(lead) > TOLERANCE_MS) lead else 0
    }

    /** Une date ISO servie, en heure de l'appareil ; illisible, elle reste telle quelle. */
    fun onDevice(iso: String?, leadMs: Long): String? =
        if (iso == null || leadMs == 0L) iso else parsed { Instant.parse(iso).plusMillis(leadMs) }?.toString() ?: iso

    private fun parsed(read: () -> Instant): Instant? = try {
        read()
    } catch (_: DateTimeParseException) {
        null
    }
}

internal fun KernelStatus.onDeviceClock(leadMs: Long): KernelStatus = copy(
    lockedUntil = KernelServerClock.onDevice(lockedUntil, leadMs),
    unlockRetryAt = KernelServerClock.onDevice(unlockRetryAt, leadMs),
)

internal fun KernelSessionGrant.onDeviceClock(leadMs: Long): KernelSessionGrant =
    copy(expiresAt = KernelServerClock.onDevice(expiresAt, leadMs) ?: expiresAt)
