package me.meeshy.sdk.model.relation

import me.meeshy.sdk.model.location.GeoPoint

/**
 * LE TEMPS RESTANT DU PARTAGE SUR LA FICHE (#22681), iso `UnifiedMapPersonCardModel.remaining(now:)` (iOS, #22643) : « encore
 * 42 min ». Un partage échu ne dit plus rien ; une échéance au-delà de ce que le contrat sert (8 h) ne peut être qu'un
 * partage sans fin, qui ne dit aucun temps.
 */
public object UnifiedMapPersonRemaining {
    public fun of(deadlineMillis: Long, nowMillis: Long): SharedLocationWindow? {
        val left = deadlineMillis - nowMillis
        if (left <= 0L || left > SharedLocationContract.MAX_LIFETIME_MS) return null
        return SharedLocationWindow.of(deadlineMillis, nowMillis)
    }
}

/**
 * LE TRAIT DE MOI À LA PERSONNE CHOISIE (#22681), iso `UnifiedMapPersonTrace` (iOS, #22643) : de ma position à la sienne
 * TELLE QUE SERVIE, avec sa distance au grain du partage (« environ » pour un partage flou). Sans ma position ou sans
 * personne choisie, rien.
 */
public data class UnifiedMapPersonTrace(val from: GeoPoint, val to: GeoPoint, val distance: UnifiedMapDistance) {
    public companion object {
        public fun make(pin: SharedLocationPin?, me: GeoPoint?): UnifiedMapPersonTrace? {
            if (pin == null || me == null) return null
            return UnifiedMapPersonTrace(me, pin.point, UnifiedMapDistance.resolve(me, pin.point, pin.precision))
        }
    }
}

/**
 * BRING SUR LA FICHE DE LA CARTE (#22681), iso `UnifiedMapCardBring` (iOS, #22640, loi 7 de la planche) : ce qui est fermé
 * est absent, sans cadenas. Un quota épuisé retire l'action, sauf pendant que le Bring envoyé sonne encore, pour qu'elle
 * dise qu'il sonne.
 */
public object UnifiedMapCardBring {
    public fun isShown(availability: BringAvailability?, isRinging: Boolean): Boolean {
        if (availability == null || !availability.available) return false
        return !availability.isExhausted || isRinging
    }
}
