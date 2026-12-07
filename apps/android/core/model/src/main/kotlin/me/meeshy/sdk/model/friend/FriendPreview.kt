package me.meeshy.sdk.model.friend

import me.meeshy.sdk.model.avatar.AvatarCircleBadge
import me.meeshy.sdk.model.battery.BatteryPersonRules
import me.meeshy.sdk.model.location.GeoPoint
import me.meeshy.sdk.model.relation.LocationMapRules
import me.meeshy.sdk.model.relation.RelationLevel
import me.meeshy.sdk.model.relation.SharedLocationEntry
import me.meeshy.sdk.model.relation.SharedLocationFreshness
import me.meeshy.sdk.model.relation.SharedLocationMotion

/** Une action du menu de l'aperçu d'une personne (vue Amis v2 B2, v3 K1), dans l'ordre du menu. */
public enum class FriendPreviewAction {
    PROFILE, WRITE, CALL, CIRCLE,
    ACCEPT, DECLINE, CANCEL,
    DIRECTIONS, BATTERY, RENAME,
    BLOCK,
    ;

    /** Bloquer est la seule action destructive : elle passe par la confirmation et le flux de blocage existants. */
    public val isDestructive: Boolean get() = this == BLOCK
}

/**
 * Qui est, pour moi, la personne dont l'aperçu s'ouvre (vue Amis v3, K1) : l'aperçu paraît dans TOUTES les listes de
 * personnes, et son menu n'offre à une personne qui n'est pas encore amie que ses gestes.
 */
public enum class FriendPreviewRelation {
    /** Une amie : tout le menu de la v2. */
    FRIEND,

    /** Elle m'a envoyé une demande (« À répondre ») : accepter, refuser. */
    RECEIVED,

    /** Je lui ai envoyé une demande (« En attente ») : annuler. */
    SENT,

    /** Ni amie ni demande en cours (suggestion, résultat de recherche). */
    STRANGER,
}

/**
 * LE MENU DE L'APERÇU D'UNE PERSONNE (B2, K1) — iso `FriendPreviewActions` (iOS) et `friend-menu.ts` (web). Des groupes
 * séparés d'un trait : la joindre · répondre à la demande · ce que notre lien ouvre · la bloquer. Une action n'y paraît
 * que si son geste existe ; un groupe vide ne se pose pas, son séparateur non plus.
 */
public object FriendPreviewActions {
    public val ORDER: List<List<FriendPreviewAction>> = listOf(
        listOf(FriendPreviewAction.PROFILE, FriendPreviewAction.WRITE, FriendPreviewAction.CALL, FriendPreviewAction.CIRCLE),
        listOf(FriendPreviewAction.ACCEPT, FriendPreviewAction.DECLINE, FriendPreviewAction.CANCEL),
        listOf(FriendPreviewAction.DIRECTIONS, FriendPreviewAction.BATTERY, FriendPreviewAction.RENAME),
        listOf(FriendPreviewAction.BLOCK),
    )

    /** Ce que le menu offre à TOUTE personne, amie ou non : la voir, lui écrire, la bloquer. */
    private val ANYONE: Set<FriendPreviewAction> =
        setOf(FriendPreviewAction.PROFILE, FriendPreviewAction.WRITE, FriendPreviewAction.BLOCK)

    /** Les gestes d'une demande, selon son sens : je réponds à celle que j'ai reçue, j'annule celle que j'ai envoyée. */
    private fun requestGestures(relation: FriendPreviewRelation): Set<FriendPreviewAction> = when (relation) {
        FriendPreviewRelation.RECEIVED -> setOf(FriendPreviewAction.ACCEPT, FriendPreviewAction.DECLINE)
        FriendPreviewRelation.SENT -> setOf(FriendPreviewAction.CANCEL)
        FriendPreviewRelation.FRIEND, FriendPreviewRelation.STRANGER -> emptySet()
    }

    /**
     * Les groupes à montrer, chacun dans son ordre.
     * - [gestures] : ce que l'hôte sait faire pour cette personne (appeler, renommer…).
     * - [sharesPosition] : elle me partage sa position en ce moment, « Itinéraire » a une destination.
     * - [level] : mon cercle avec elle, tel que servi ; la batterie ne se demande qu'à un Sang.
     * - [relation] : une personne qui n'est pas encore amie n'a que ses gestes (K1).
     */
    public fun groups(
        gestures: Set<FriendPreviewAction>,
        sharesPosition: Boolean,
        level: RelationLevel?,
        relation: FriendPreviewRelation = FriendPreviewRelation.FRIEND,
    ): List<List<FriendPreviewAction>> =
        ORDER.map { group -> group.filter { offered(it, gestures, sharesPosition, level, relation) } }.filter { it.isNotEmpty() }

    public fun offered(
        action: FriendPreviewAction,
        gestures: Set<FriendPreviewAction>,
        sharesPosition: Boolean,
        level: RelationLevel?,
        relation: FriendPreviewRelation = FriendPreviewRelation.FRIEND,
    ): Boolean {
        if (action !in gestures) return false
        if (action in ANYONE) return true
        if (action in ORDER[1]) return action in requestGestures(relation)
        if (relation != FriendPreviewRelation.FRIEND) return false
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
