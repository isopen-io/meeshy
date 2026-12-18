package me.meeshy.sdk.model.relation

import me.meeshy.sdk.model.location.GeoPoint
import me.meeshy.sdk.model.motion.MotionState

/**
 * Comment la personne se déplace, sur la mini-carte du lien : seulement ce qui est SERVI, par deux voies que la passerelle
 * juge chacune. Le mode d'un Sang (`motion:updated`, accord par personne) d'abord, avec sa durée ; sinon le déplacement
 * que le partage porte à la précision exacte, frais de moins de cinq minutes et dessiné ([SharedLocationPin.drawnMotion]).
 */
public sealed interface LinkWhereMotion {
    public data class Blood(val state: MotionState) : LinkWhereMotion

    public data class Shared(val motion: SharedLocationMotion) : LinkWhereMotion
}

/**
 * LA MINI-CARTE DU LIEN (#23522, iso #23520, web #23521) : la position que la personne me SERT, telle que servie (jamais
 * plus fine), son heure, et son déplacement s'il est servi. Sans position servie, aucune section : [of] rend `null`,
 * même si un mode est servi.
 */
public data class LinkWhere(val point: GeoPoint, val atMillis: Long?, val motion: LinkWhereMotion?) {
    public companion object {
        public fun of(pin: SharedLocationPin?, atMillis: Long?, blood: MotionState?, nowMillis: Long): LinkWhere? {
            val served = pin ?: return null
            return LinkWhere(served.point, atMillis, motionOf(served, blood, nowMillis))
        }

        private fun motionOf(pin: SharedLocationPin, blood: MotionState?, nowMillis: Long): LinkWhereMotion? =
            blood?.takeIf { it.userId == pin.userId && it.isLiveAt(nowMillis) }?.let(LinkWhereMotion::Blood)
                ?: pin.drawnMotion(nowMillis)?.let(LinkWhereMotion::Shared)
    }
}
