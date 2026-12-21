package me.meeshy.sdk.model.call

/**
 * **UN APPEL REFUSÉ NE RESONNE PAS À LA RECONNEXION** (#25299, web #24468). À la reconnexion, `call:check-active`
 * rejoue `call:initiated` pour un appel encore en sonnerie, et la passerelle le traite avant la dette du refus : sans
 * mémoire, l'appel qu'on vient de refuser sonnait de nouveau. Seule une INVITATION explicite ([WaitingCall.isInvitation])
 * le fait resonner : c'est un geste neuf de quelqu'un, pas une relecture.
 *
 * Bornée à [MAX_REMEMBERED] (une anomalie, pas un journal) : le plus ancien refus s'oublie le premier. Filtre client
 * seul, rien ne change sur le fil.
 */
class DeclinedCallMemory {

    private val lock = Any()
    private val declined = LinkedHashSet<String>()

    /** Retient un refus ; idempotent, et un refus répété redevient le plus récent. */
    fun remember(callId: String) {
        if (callId.isBlank()) return
        synchronized(lock) {
            declined.remove(callId)
            declined.add(callId)
            while (declined.size > MAX_REMEMBERED) declined.remove(declined.first())
        }
    }

    /** `true` quand cette sonnerie est une relecture d'un appel refusé : elle ne sonne pas. */
    fun silences(offer: WaitingCall): Boolean = synchronized(lock) { offer.callId in declined } && !offer.isInvitation

    companion object {
        const val MAX_REMEMBERED = 8
    }
}
