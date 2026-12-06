package me.meeshy.sdk.model.friend

import me.meeshy.sdk.model.avatar.AvatarCircleBadge
import me.meeshy.sdk.model.battery.BatteryPersonRules
import me.meeshy.sdk.model.location.GeoPoint
import me.meeshy.sdk.model.relation.LocationMapRules
import me.meeshy.sdk.model.relation.RelationLevel
import me.meeshy.sdk.model.relation.SharedLocationEntry
import me.meeshy.sdk.model.relation.SharedLocationFreshness
import me.meeshy.sdk.model.relation.SharedLocationMotion

/** Une action du menu de l'aperçu d'un ami (vue Amis v2, B2), dans l'ordre du menu. */
public enum class FriendPreviewAction {
    PROFILE, WRITE, CALL, CIRCLE,
    DIRECTIONS, BATTERY, RENAME,
    BLOCK,
    ;

    /** Bloquer est la seule action destructive : elle passe par la confirmation et le flux de blocage existants. */
    public val isDestructive: Boolean get() = this == BLOCK
}

/**
 * LE MENU DE L'APERÇU D'UN AMI (B2) — iso `FriendPreviewActions` (iOS) et `friend-menu.ts` (web). Trois groupes séparés
 * d'un trait : le joindre · ce que notre lien ouvre · le bloquer. Une action n'y paraît que si son geste existe ; un
 * groupe vide ne se pose pas, son séparateur non plus.
 */
public object FriendPreviewActions {
    public val ORDER: List<List<FriendPreviewAction>> = listOf(
        listOf(FriendPreviewAction.PROFILE, FriendPreviewAction.WRITE, FriendPreviewAction.CALL, FriendPreviewAction.CIRCLE),
        listOf(FriendPreviewAction.DIRECTIONS, FriendPreviewAction.BATTERY, FriendPreviewAction.RENAME),
        listOf(FriendPreviewAction.BLOCK),
    )

    /**
     * Les groupes à montrer, chacun dans son ordre.
     * - [gestures] : ce que l'hôte sait faire pour cette personne (appeler, renommer…).
     * - [sharesPosition] : elle me partage sa position en ce moment, « Itinéraire » a une destination.
     * - [level] : mon cercle avec elle, tel que servi ; la batterie ne se demande qu'à un Sang.
     */
    public fun groups(gestures: Set<FriendPreviewAction>, sharesPosition: Boolean, level: RelationLevel?): List<List<FriendPreviewAction>> =
        ORDER.map { group -> group.filter { offered(it, gestures, sharesPosition, level) } }.filter { it.isNotEmpty() }

    public fun offered(action: FriendPreviewAction, gestures: Set<FriendPreviewAction>, sharesPosition: Boolean, level: RelationLevel?): Boolean {
        if (action !in gestures) return false
        return when (action) {
            FriendPreviewAction.DIRECTIONS -> sharesPosition
            FriendPreviewAction.BATTERY -> level != null && BatteryPersonRules.mayPull(level)
            else -> true
        }
    }
}

/**
 * CE QUE L'APERÇU D'UN AMI DIT (B1), en valeurs — iso `FriendPreviewFacts` (iOS). Seulement ce qui est servi :
 * - la mini-carte et la fraîcheur, s'il me partage sa position ;
 * - la distance entre nous quand sa position ET la mienne sont connues ; sinon, pour un Sang, la distance que la
 *   passerelle sert ([showsBloodDistance]) ;
 * - le déplacement, frais de moins de cinq minutes et en mouvement ;
 * - le cercle, nommé au-dessus de Public.
 * La batterie et l'écoute se montrent quand leur magasin les tient : l'hôte les lit, rien ici ne les devine.
 */
public data class FriendPreviewFacts(
    val circle: RelationLevel?,
    val position: SharedLocationEntry?,
    val freshness: SharedLocationFreshness?,
    val distanceMeters: Double?,
    val showsBloodDistance: Boolean,
    val motion: SharedLocationMotion?,
) {
    /** La mini-carte se pose seulement s'il me partage sa position. */
    val showsMap: Boolean get() = position != null

    public companion object {
        public fun of(
            level: RelationLevel?,
            position: SharedLocationEntry?,
            me: GeoPoint?,
            hasBloodDistance: Boolean,
            nowMillis: Long,
        ): FriendPreviewFacts {
            val circle = AvatarCircleBadge.shownLevel(level)
            val meters = if (position != null && me != null) {
                LocationMapRules.distanceMeters(me.latitude, me.longitude, position.latitude, position.longitude)
            } else {
                null
            }
            return FriendPreviewFacts(
                circle = circle,
                position = position,
                freshness = position?.let { SharedLocationFreshness.of(it.updatedAtMillis, nowMillis) },
                distanceMeters = meters,
                showsBloodDistance = meters == null && hasBloodDistance && circle == RelationLevel.BLOOD,
                motion = position?.let {
                    SharedLocationMotion.drawn(SharedLocationMotion.shown(it.motion, it.updatedAtMillis, nowMillis))
                },
            )
        }
    }
}
