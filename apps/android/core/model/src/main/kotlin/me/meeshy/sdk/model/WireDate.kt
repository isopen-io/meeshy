package me.meeshy.sdk.model

import java.time.Instant
import java.time.OffsetDateTime
import java.time.ZoneOffset
import java.time.format.DateTimeFormatter
import java.util.Locale

/**
 * LES DATES DU FIL — la source unique de ce que le client écrit à la passerelle et relit de ce
 * qu'elle sert. Miroir de `WireDate` (`packages/MeeshySDK/.../Utils/WireDate.swift`, #6609).
 *
 * La passerelle sérialise par `toISOString` (`2026-09-15T09:34:23.563Z`) et valide ses entrées par
 * `z.string().datetime({ offset: true })`. Le client écrit donc une date-heure ISO 8601 COMPLÈTE,
 * en UTC, à TROIS chiffres de millisecondes, et relit avec ET sans fractions de seconde.
 *
 * Pourquoi ne pas écrire `Instant.toString()` : il omet les fractions à la seconde ronde
 * (`…:23Z`) et les écrit sur 1, 2, 3, 6 ou 9 chiffres selon la valeur (`…:23.5Z`). Valide pour la
 * passerelle, mais illisible comme clé de comparaison, et deux dates égales à la milliseconde
 * s'écrivent alors de deux façons.
 *
 * L'arrondi est une règle écrite : une date sous la milliseconde s'arrondit vers le BAS, jamais
 * vers le haut — un watermark écrit plus tard que lui-même ferait sauter une ligne du delta.
 */
public object WireDate {

    private val formatter: DateTimeFormatter =
        DateTimeFormatter.ofPattern("uuuu-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.ROOT).withZone(ZoneOffset.UTC)

    /** `2026-09-15T09:34:23.563Z` pour des millisecondes depuis l'époque. */
    public fun string(epochMillis: Long): String = formatter.format(Instant.ofEpochMilli(epochMillis))

    /**
     * `2026-09-15T09:34:23.563Z` pour un instant, arrondi vers le BAS à la milliseconde
     * (`Instant.toEpochMilli` plancher, y compris avant l'époque).
     */
    public fun string(instant: Instant): String = string(instant.toEpochMilli())

    /**
     * Les millisecondes depuis l'époque d'une date-heure ISO 8601 avec ou sans fractions, en `Z`
     * ou avec décalage. `null` pour tout le reste — une heure seule n'est pas une date, ni une
     * chaîne vide ou blanche. Une fraction plus fine que la milliseconde est arrondie vers le bas.
     */
    public fun epochMillis(value: String?): Long? {
        if (value.isNullOrBlank()) return null
        return wireEpochMillis(value) ?: generalInstant(value)?.toEpochMilli()
    }

    /** Même lecture que [epochMillis], rendue comme [Instant]. */
    public fun instant(value: String?): Instant? {
        if (value.isNullOrBlank()) return null
        return wireEpochMillis(value)?.let(Instant::ofEpochMilli) ?: generalInstant(value)
    }

    private fun generalInstant(value: String): Instant? =
        runCatching { Instant.parse(value) }
            .recoverCatching { OffsetDateTime.parse(value).toInstant() }
            .getOrNull()

    /**
     * #22542 — la forme que la passerelle sert (`uuuu-MM-ddTHH:mm:ss[.f…]Z`), lue sans formateur : le fil
     * relit des dates à chaque rangée composée et `Instant.parse` y coûtait cher. `null` dès que la chaîne
     * s'écarte de cette forme ou nomme un jour qui n'existe pas : la lecture générale tranche alors.
     */
    private fun wireEpochMillis(value: String): Long? {
        val length = value.length
        if (length < 20 || value[length - 1] != 'Z') return null
        if (value[4] != '-' || value[7] != '-' || value[10] != 'T' || value[13] != ':' || value[16] != ':') return null
        val year = digits(value, 0, 4)
        val month = digits(value, 5, 2)
        val day = digits(value, 8, 2)
        val hour = digits(value, 11, 2)
        val minute = digits(value, 14, 2)
        val second = digits(value, 17, 2)
        if (year < 0 || month !in 1..12 || day < 1 || day > daysInMonth(year, month)) return null
        if (hour !in 0..23 || minute !in 0..59 || second !in 0..59) return null
        val millis = fractionMillis(value, length) ?: return null
        val days = epochDay(year, month, day)
        return ((days * 24 + hour) * 60 + minute) * 60_000L + second * 1_000L + millis
    }

    private fun fractionMillis(value: String, length: Int): Long? {
        if (length == 20) return 0L
        val fraction = length - 21
        if (value[19] != '.' || fraction !in 1..9) return null
        if (digits(value, 20, fraction) < 0) return null
        val head = minOf(fraction, 3)
        return digits(value, 20, head).toLong() * POWERS[3 - head]
    }

    private val POWERS = longArrayOf(1L, 10L, 100L, 1_000L)

    private fun digits(value: String, start: Int, count: Int): Int {
        var result = 0
        for (index in start until start + count) {
            val digit = value[index] - '0'
            if (digit !in 0..9) return -1
            result = result * 10 + digit
        }
        return result
    }

    private fun daysInMonth(year: Int, month: Int): Int = when (month) {
        2 -> if (year % 4 == 0 && (year % 100 != 0 || year % 400 == 0)) 29 else 28
        4, 6, 9, 11 -> 30
        else -> 31
    }

    private fun epochDay(year: Int, month: Int, day: Int): Long =
        java.time.LocalDate.of(year, month, day).toEpochDay()
}
