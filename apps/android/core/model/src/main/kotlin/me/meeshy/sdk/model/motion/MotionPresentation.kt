package me.meeshy.sdk.model.motion

import java.time.ZoneId
import java.util.Locale
import me.meeshy.sdk.model.phonereachability.PhoneReachabilityPresentation
import me.meeshy.sdk.model.relation.RelationLevel

/**
 * « À pied depuis … » : la règle de durée (#18742), une seule pour toutes les surfaces —
 * - moins d'une heure : les minutes (« depuis 10 min »), jamais moins d'une ;
 * - en mouvement au-delà : les heures et les minutes (« depuis 1 h 20 ») — un trajet se compte en durée ;
 * - immobile au-delà : l'heure LOCALE du début au format de la langue (« depuis 14:05 »), le jour ou la date au-delà
 *   d'aujourd'hui (même forme que l'injoignabilité et « en appel »).
 */
public sealed interface MotionSince {
    public data class Minutes(val minutes: Int) : MotionSince

    public data class Hours(val hours: Int, val minutes: Int) : MotionSince

    public data class Clock(val text: String) : MotionSince
}

/** La présentation PURE du mode de déplacement : aucune ressource, les libellés se composent dans la couche écran. */
public object MotionPresentation {
    private const val MINUTE_MS = 60_000L
    private const val HOUR_MINUTES = 60L

    public fun since(mode: MotionMode, sinceMillis: Long, nowMillis: Long, zone: ZoneId, locale: Locale): MotionSince {
        val minutes = (nowMillis - sinceMillis) / MINUTE_MS
        if (minutes < HOUR_MINUTES) return MotionSince.Minutes(minutes.coerceAtLeast(1L).toInt())
        if (mode == MotionMode.STATIONARY) {
            return MotionSince.Clock(PhoneReachabilityPresentation.sinceText(sinceMillis, nowMillis, zone, locale))
        }
        return MotionSince.Hours((minutes / HOUR_MINUTES).toInt(), (minutes % HOUR_MINUTES).toInt())
    }

    /** Combien de temps [state] reste affichable à [nowMillis] ; `null` s'il ne l'est plus (ou n'existe pas). */
    public fun visibleFor(state: MotionState?, nowMillis: Long): Long? =
        state?.takeIf { it.isLiveAt(nowMillis) }?.let { it.expiresAtMillis - nowMillis }
}

/**
 * Qui voit quoi, côté CLIENT (la loi reste au serveur, ceci ne fait que choisir quoi PROPOSER) : le mode se partage au
 * Sang seulement (`device.motion`, l'équipe y est servie au niveau Sang), sous un accord STOCKÉ par personne — jamais
 * pré-coché — et sous la coupure globale. Mon propre état ne m'est jamais montré.
 */
public object MotionPersonRules {
    public fun mayShare(level: RelationLevel): Boolean = level >= RelationLevel.BLOOD

    public fun checked(shared: Boolean, globalOn: Boolean): Boolean = shared && globalOn

    public fun shows(userId: String?, viewerId: String?): Boolean = !userId.isNullOrBlank() && userId != viewerId
}

/**
 * « Awa est peut-être au volant » (ACT-02, #18754) : au geste d'appel, un avertissement s'interpose quand l'état SERVI
 * et non expiré de la personne est [MotionMode.AUTOMOTIVE]. Jamais « conduit » (on ne sait pas si elle est passagère),
 * jamais un blocage : un geste de plus. Le transport en commun n'avertit pas.
 */
public object MotionCallWarning {
    public fun shouldWarn(state: MotionState?, nowMillis: Long): Boolean =
        state != null && state.mode == MotionMode.AUTOMOTIVE && state.isLiveAt(nowMillis)

    /** Le geste d'appel vers [userId] lu au moment du geste (la liste des conversations, #21148) : jamais moi-même. */
    public fun shouldWarnBeforeCalling(roster: MotionRoster, viewerId: String?, userId: String?, nowMillis: Long): Boolean =
        MotionPersonRules.shows(userId, viewerId) && shouldWarn(roster.stateOf(userId, nowMillis), nowMillis)
}
