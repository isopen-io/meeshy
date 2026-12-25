package me.meeshy.sdk.model.lifetime

import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonPrimitive

enum class MessageLifetimeUnit { YEAR, MONTH, DAY, HOUR, MINUTE }

data class MessageLifetimePart(val value: Long, val unit: MessageLifetimeUnit)

/** [approximate] : il reste du temps que [parts] ne dit pas. */
data class MessageLifetimeParts(val parts: List<MessageLifetimePart>, val approximate: Boolean)

/**
 * LA DURÉE DE VIE des messages d'une conversation (#26334), commune à tous ses membres et distincte de la FLAMME d'un
 * message (`expiresAt`, `ephemeralDuration`). Miroir de `packages/shared/utils/message-lifetime.ts`, qui fait foi ;
 * `MessageLifetimeVectorsTest` rejoue ses vecteurs.
 */
object MessageLifetime {
    private const val MINUTE_S = 60
    private const val HOUR_S = 60 * MINUTE_S
    private const val DAY_S = 24 * HOUR_S
    private const val MONTH_S = 30 * DAY_S
    private const val YEAR_S = 365 * DAY_S

    const val MIN_SECONDS: Int = MINUTE_S
    const val MAX_SECONDS: Int = 5 * YEAR_S
    const val STEP_SECONDS: Int = MINUTE_S

    /** Les durées proposées, dans l'ordre : 30 min, 1 h, 12 h, 24 h, 7 jours, 1, 3 et 9 mois, 1 an. */
    val PRESETS_SECONDS: List<Int> = listOf(
        30 * MINUTE_S, HOUR_S, 12 * HOUR_S, 24 * HOUR_S, 7 * DAY_S, MONTH_S, 3 * MONTH_S, 9 * MONTH_S, YEAR_S,
    )

    private const val DAY_MINUTES = (DAY_S / MINUTE_S).toLong()
    private const val DAY_HOURS = (DAY_S / HOUR_S).toLong()

    private val MINUTES_BY_UNIT: List<Pair<MessageLifetimeUnit, Long>> = listOf(
        MessageLifetimeUnit.YEAR to (YEAR_S / MINUTE_S).toLong(),
        MessageLifetimeUnit.MONTH to (MONTH_S / MINUTE_S).toLong(),
        MessageLifetimeUnit.DAY to DAY_MINUTES,
        MessageLifetimeUnit.HOUR to (HOUR_S / MINUTE_S).toLong(),
        MessageLifetimeUnit.MINUTE to 1L,
    )

    /** Un entier écrit comme un NOMBRE sur le fil ; tout le reste n'est pas une durée. */
    fun wholeNumber(element: JsonElement?): Long? {
        val raw = element as? JsonPrimitive ?: return null
        if (raw is JsonNull || raw.isString) return null
        val value = raw.content.toDoubleOrNull() ?: return null
        return value.takeIf { it == Math.rint(it) && Math.abs(it) <= MAX_EXACT_INTEGER }?.toLong()
    }

    /** Ce qu'un réglage accepte : un nombre entier de minutes, d'une minute à cinq ans. `null` (désactivé) n'est pas une durée. */
    fun isAdmissible(seconds: Long?): Boolean =
        seconds != null && seconds % STEP_SECONDS == 0L && seconds in MIN_SECONDS.toLong()..MAX_SECONDS.toLong()

    /**
     * Comment une durée se DIT : ses deux plus grandes unités non nulles. Vingt-quatre heures tout juste restent des
     * heures, comme on les choisit. Aucun plafond : une durée qu'un serveur à venir admettrait se dit encore.
     */
    fun parts(minutes: Long): MessageLifetimeParts? {
        if (minutes < 1) return null
        if (minutes == DAY_MINUTES) return MessageLifetimeParts(listOf(MessageLifetimePart(DAY_HOURS, MessageLifetimeUnit.HOUR)), approximate = false)
        val spelled = MINUTES_BY_UNIT.fold(minutes to emptyList<MessageLifetimePart>()) { (left, parts), (unit, size) ->
            if (left < size) left to parts else (left % size) to (parts + MessageLifetimePart(left / size, unit))
        }.second
        return MessageLifetimeParts(spelled.take(SPOKEN_UNITS), approximate = spelled.size > SPOKEN_UNITS)
    }

    /** Les unités d'une durée en SECONDES ; `null` hors d'un nombre entier de minutes. */
    fun partsOfSeconds(seconds: Long): MessageLifetimeParts? =
        if (seconds % STEP_SECONDS == 0L) parts(seconds / STEP_SECONDS) else null

    private const val SPOKEN_UNITS = 2
    private const val MAX_EXACT_INTEGER = 9_007_199_254_740_991.0
}
