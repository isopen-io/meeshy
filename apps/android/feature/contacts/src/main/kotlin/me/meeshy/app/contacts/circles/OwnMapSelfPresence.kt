package me.meeshy.app.contacts.circles

import me.meeshy.sdk.model.MoodStatusExpiry
import me.meeshy.sdk.model.StatusEntry

/** Où en est l'accès à ma position, iso `UnifiedMapSelfAccess` (iOS #22230) : les mêmes quatre états. */
enum class OwnMapAccess {
    /** Ma position est connue : mon épingle est posée. */
    LOCATED,

    /** L'accès est accordé, le relevé n'est pas encore arrivé. */
    LOCATING,

    /** L'accès n'a pas été refusé : « Activer ma position » le demande. */
    ASKABLE,

    /** L'accès est refusé : « Activer ma position » ouvre les réglages du système, seul endroit où il se rend. */
    REFUSED,
    ;

    val offersToEnable: Boolean get() = this == ASKABLE || this == REFUSED

    companion object {
        fun of(granted: Boolean, refused: Boolean, hasPosition: Boolean): OwnMapAccess = when {
            hasPosition -> LOCATED
            granted -> LOCATING
            refused -> REFUSED
            else -> ASKABLE
        }
    }
}

/** La ligne sous « Ma position », iso `UnifiedMapSelfCopy.access` puis `status` : sans ma position, elle dit pourquoi. */
sealed interface OwnCardStatus {
    data object Nobody : OwnCardStatus

    data class SeenBy(val count: Int) : OwnCardStatus

    data class Access(val access: OwnMapAccess) : OwnCardStatus

    companion object {
        fun of(access: OwnMapAccess, viewers: Int): OwnCardStatus = when {
            access != OwnMapAccess.LOCATED -> Access(access)
            viewers > 0 -> SeenBy(viewers)
            else -> Nobody
        }
    }
}

/**
 * Ce que MOI tient en bas de la carte, iso `UnifiedMapStage.showsSelfCard` / `showsSelfHandle` (iOS #22230) : ma carte de
 * configuration ouverte d'office, sa poignée une fois repliée, ou rien quand une personne choisie ou la liste tient le bas.
 */
enum class OwnSelfBottom {
    CARD,
    HANDLE,
    NONE,
    ;

    companion object {
        fun of(folded: Boolean, personHoldsBottom: Boolean, listHoldsBottom: Boolean): OwnSelfBottom = when {
            personHoldsBottom || listHoldsBottom -> NONE
            folded -> HANDLE
            else -> CARD
        }
    }
}

/** MON humeur : l'emoji de mon statut encore vivant ; aucun statut, rien (comme un ami sans humeur). */
object OwnMood {
    fun of(statuses: List<StatusEntry>, myId: String, nowMillis: Long): String? = statuses
        .firstOrNull { it.userId == myId && !MoodStatusExpiry.isExpired(it.createdAt, it.expiresAt, nowMillis) && it.moodEmoji.isNotBlank() }
        ?.moodEmoji
}
