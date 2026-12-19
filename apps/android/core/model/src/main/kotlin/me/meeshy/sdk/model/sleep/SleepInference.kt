package me.meeshy.sdk.model.sleep

import java.time.Instant
import java.time.ZoneId
import kotlinx.serialization.Serializable

/**
 * Ce que l'appareil observe, horodaté : rien de plus que ce que le sommeil exige. Ni niveau de batterie, ni application,
 * ni durée d'écran : ces signaux restent sur l'appareil, seul le passage déduit en sort ([SleepReportBody]).
 */
@Serializable
public enum class DeviceSignalKind {
    /** `ACTION_POWER_CONNECTED`, ou la charge lue au démarrage. */
    POWER_CONNECTED,

    /** `ACTION_POWER_DISCONNECTED`, ou la décharge lue au démarrage. */
    POWER_DISCONNECTED,

    /** `ACTION_SCREEN_OFF` : le début possible d'une inactivité. */
    SCREEN_OFF,

    /** `ACTION_USER_PRESENT` (déverrouillage) ou l'app au premier plan : une ACTIVITÉ. */
    USER_ACTIVE,
}

@Serializable
public data class DeviceSignal(val kind: DeviceSignalKind, val atMillis: Long)

/** Un passage déduit : l'état, et l'instant où il a commencé. */
public data class SleepTransition(val state: SleepStateValue, val sinceMillis: Long)

/**
 * LA DÉDUCTION DU SOMMEIL (#18740), sur l'appareil et lui seul — une fonction PURE, sans horloge ni système.
 *
 * - **Endormi** : en charge et inactif (écran éteint, aucune activité) depuis au moins [REST_MS], à un instant de la
 *   nuit locale ([NIGHT_START_HOUR] h → [NIGHT_END_HOUR] h). Le début est celui de l'INACTIVITÉ.
 * - **Réveillé·e** : la première activité hors de la nuit (après 4 h), ou une activité qui suit un débranchement. Le
 *   début est cet instant. Un coup d'œil nocturne, toujours en charge, ne réveille pas.
 *
 * Sans sommeil déduit, aucune activité ne dit « réveillé·e » : on ne prétend rien qu'on n'a pas vu.
 */
public object SleepInference {
    public const val NIGHT_START_HOUR: Int = 21
    public const val NIGHT_END_HOUR: Int = 4
    public const val REST_MS: Long = 30L * 60_000L

    public fun transitions(signals: List<DeviceSignal>, nowMillis: Long, zone: ZoneId): List<SleepTransition> {
        val ordered = signals.filter { it.atMillis <= nowMillis }.sortedBy { it.atMillis }
        val walked = ordered.fold(Walk()) { walk, signal -> walk.settle(signal.atMillis, zone).on(signal, zone) }
        return walked.settle(nowMillis, zone).transitions
    }

    public fun isNight(atMillis: Long, zone: ZoneId): Boolean {
        val hour = Instant.ofEpochMilli(atMillis).atZone(zone).hour
        return hour >= NIGHT_START_HOUR || hour < NIGHT_END_HOUR
    }

    /** Le premier instant de la nuit où un repos commencé à [restStart] compte [REST_MS] : quand relire, l'écran éteint. */
    public fun decisionAt(restStart: Long, zone: ZoneId): Long {
        val earliest = restStart + REST_MS
        if (isNight(earliest, zone)) return earliest
        return Instant.ofEpochMilli(earliest).atZone(zone).toLocalDate().atTime(NIGHT_START_HOUR, 0).atZone(zone).toInstant().toEpochMilli()
    }

    private fun asleepAt(restStart: Long, until: Long, zone: ZoneId): Long? = decisionAt(restStart, zone).takeIf { it <= until }

    private data class Walk(
        val chargingSince: Long? = null,
        val inactiveSince: Long? = null,
        val asleep: Boolean = false,
        val unplugged: Boolean = false,
        val transitions: List<SleepTransition> = emptyList(),
    ) {
        fun settle(until: Long, zone: ZoneId): Walk {
            if (asleep) return this
            val charging = chargingSince ?: return this
            val idle = inactiveSince ?: return this
            asleepAt(maxOf(charging, idle), until, zone) ?: return this
            return copy(asleep = true, unplugged = false, transitions = transitions + SleepTransition(SleepStateValue.ASLEEP, idle))
        }

        fun on(signal: DeviceSignal, zone: ZoneId): Walk = when (signal.kind) {
            DeviceSignalKind.POWER_CONNECTED -> copy(chargingSince = chargingSince ?: signal.atMillis, unplugged = false)
            DeviceSignalKind.POWER_DISCONNECTED -> copy(chargingSince = null, unplugged = asleep)
            DeviceSignalKind.SCREEN_OFF -> copy(inactiveSince = inactiveSince ?: signal.atMillis)
            DeviceSignalKind.USER_ACTIVE -> active(signal.atMillis, zone)
        }

        private fun active(at: Long, zone: ZoneId): Walk {
            val woke = asleep && (unplugged || !isNight(at, zone))
            if (!woke) return copy(inactiveSince = null)
            return copy(
                inactiveSince = null,
                asleep = false,
                unplugged = false,
                transitions = transitions + SleepTransition(SleepStateValue.AWAKE, at),
            )
        }
    }
}

/**
 * Le journal des signaux de l'appareil, rangé sur l'appareil (jamais envoyé) pour survivre à un processus tué : les
 * signaux de [RETENTION_MS], au plus [MAX_SIGNALS], et TOUJOURS le dernier signal de charge — un téléphone branché
 * depuis deux jours est encore en charge.
 */
@Serializable
public data class SleepSignalLog(val signals: List<DeviceSignal> = emptyList()) {
    public fun appended(signal: DeviceSignal, nowMillis: Long): SleepSignalLog = trimmed(signals + signal, nowMillis)

    /**
     * La charge lue À L'INSTANT ([pluggedNow]) quand le journal la contredit (un débranchement manqué, processus tué) :
     * un signal de charge daté de [nowMillis] — on ne sait pas quand elle a commencé, donc on ne l'invente pas plus tôt.
     */
    public fun withPower(pluggedNow: Boolean, nowMillis: Long): SleepSignalLog {
        val lastPower = signals.lastOrNull { it.kind.isPower }?.kind
        val observed = if (pluggedNow) DeviceSignalKind.POWER_CONNECTED else DeviceSignalKind.POWER_DISCONNECTED
        if (lastPower == observed || (lastPower == null && !pluggedNow)) return this
        return appended(DeviceSignal(observed, nowMillis), nowMillis)
    }

    public companion object {
        public const val RETENTION_MS: Long = 26L * 3_600_000L
        public const val MAX_SIGNALS: Int = 256

        private val DeviceSignalKind.isPower: Boolean
            get() = this == DeviceSignalKind.POWER_CONNECTED || this == DeviceSignalKind.POWER_DISCONNECTED

        private fun trimmed(all: List<DeviceSignal>, nowMillis: Long): SleepSignalLog {
            val recent = all.filter { it.atMillis >= nowMillis - RETENTION_MS }
            val lastPower = all.lastOrNull { it.kind.isPower }
            val kept = if (lastPower == null || lastPower in recent) recent else listOf(lastPower) + recent
            return SleepSignalLog(kept.takeLast(MAX_SIGNALS))
        }
    }
}
