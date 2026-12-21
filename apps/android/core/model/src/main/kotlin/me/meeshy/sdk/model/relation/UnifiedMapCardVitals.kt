package me.meeshy.sdk.model.relation

import me.meeshy.sdk.model.PresenceState
import me.meeshy.sdk.model.UserPresence
import me.meeshy.sdk.model.callavailability.CallAvailabilityState
import me.meeshy.sdk.model.dailyactivity.DailyActivityState
import me.meeshy.sdk.model.isoToEpochMillisOrNull
import me.meeshy.sdk.model.unwell.UnwellState

/** Le ton d'un signal de vie : l'alerte pour le malaise, le succès pour la dispo d'appel, le reste discret. */
public enum class UnifiedMapCardVitalTone { ALERT, SUCCESS, NEUTRAL }

/**
 * UN SIGNAL DE VIE SUR LA PLAQUE (#25270), iso `UnifiedMapCardVital` (iOS, #25267) : un glyphe et une valeur courte, dans
 * l'ordre de ce qui compte — le malaise d'abord, puis la disponibilité pour un appel, les pas du jour, et la dernière présence.
 */
public sealed interface UnifiedMapCardVital {
    public val tone: UnifiedMapCardVitalTone

    public data class Unwell(val sinceMillis: Long) : UnifiedMapCardVital {
        override val tone: UnifiedMapCardVitalTone get() = UnifiedMapCardVitalTone.ALERT
    }

    public data class CallAvailable(val untilMillis: Long) : UnifiedMapCardVital {
        override val tone: UnifiedMapCardVitalTone get() = UnifiedMapCardVitalTone.SUCCESS
    }

    public data class Steps(val count: Int) : UnifiedMapCardVital {
        override val tone: UnifiedMapCardVitalTone get() = UnifiedMapCardVitalTone.NEUTRAL
    }

    public data class LastSeen(val atMillis: Long) : UnifiedMapCardVital {
        override val tone: UnifiedMapCardVitalTone get() = UnifiedMapCardVitalTone.NEUTRAL
    }
}

/**
 * Ce que l'hôte tient de SERVI sur la vie d'une personne (#25270), iso `UnifiedMapCardVitals` (iOS, #25267) : son malaise,
 * sa disponibilité pour un appel, ses pas du jour et sa présence. Ce qui s'en montre se juge à l'instant, sous la loi d'accès
 * du cercle servi : ni ce que le cercle ferme (même resté en cache), ni ce qui est échu, ni zéro pas.
 */
public data class UnifiedMapCardVitals(
    val unwell: UnwellState? = null,
    val callAvailability: CallAvailabilityState? = null,
    val activity: DailyActivityState? = null,
    val presence: UserPresence? = null,
) {
    public fun shown(level: RelationLevel?, nowMillis: Long): List<UnifiedMapCardVital> = listOfNotNull(
        unwell?.takeIf { opens(RelationFeature.HEALTH_UNWELL, level) && it.isLive(nowMillis) }
            ?.let { UnifiedMapCardVital.Unwell(it.sinceMillis) },
        callAvailability?.takeIf { opens(RelationFeature.PRESENCE_CALL_AVAILABILITY, level) && it.isLive(nowMillis) }
            ?.let { UnifiedMapCardVital.CallAvailable(it.untilMillis) },
        activity?.takeIf { opens(RelationFeature.HEALTH_ACTIVITY, level) && it.isLive(nowMillis) && it.steps > 0 }
            ?.let { UnifiedMapCardVital.Steps(it.steps) },
        lastSeen(nowMillis)?.let { UnifiedMapCardVital.LastSeen(it) },
    )

    /**
     * « Vu il y a … » ne double pas le point vert, et ne se dit que d'une date SERVIE : la passerelle ne la sert qu'au cercle
     * qui l'ouvre (un Ami ne reçoit que « en ligne ou rien », #13928), la plaque ne fabrique rien.
     */
    private fun lastSeen(nowMillis: Long): Long? {
        val served = presence ?: return null
        val at = isoToEpochMillisOrNull(served.lastActiveAt) ?: return null
        if (at > nowMillis || served.state(nowMillis) == PresenceState.ONLINE) return null
        return at
    }

    private fun opens(feature: RelationFeature, level: RelationLevel?): Boolean = level != null && level >= feature.minimumLevel
}

/**
 * LE MALAISE SUR L'ÉPINGLE (#25270), iso `LocationMapPinUnwellMark` (iOS, #25267) : au-dessus de l'avatar, le cœur d'alerte
 * — rien sans état servi, rien sous un cercle qui ne l'ouvre pas, rien passé `expiresAt`. Muet : la plaque le dit en entier.
 */
public object UnifiedMapPinUnwell {
    public fun shows(state: UnwellState?, circle: SharedLocationCircle?, nowMillis: Long): Boolean =
        state != null && circle != null && circle.level >= RelationFeature.HEALTH_UNWELL.minimumLevel && state.isLive(nowMillis)
}
