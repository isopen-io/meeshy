package me.meeshy.sdk.model.call

/**
 * Ce que l'en-tête d'une conversation sait de l'appel local : deux faits, jamais l'état complet
 * de la pile d'appel (miroir de `CallHeaderSnapshot`, iOS `CallHeaderSnapshot.swift`).
 */
data class CallHeaderSnapshot(
    val isActive: Boolean,
    val conversationId: String?,
) {
    /**
     * Un appel actif ne s'affiche que dans la conversation qui l'héberge. Un identifiant inconnu
     * dégrade en affichant la pastille : jamais priver l'utilisateur d'un chemin de retour.
     */
    fun showsReturnIndicator(conversationId: String): Boolean {
        if (!isActive) return false
        val hosting = this.conversationId?.takeIf { it.isNotBlank() } ?: return true
        return hosting == conversationId
    }

    /**
     * L'appel en cours se tient DANS cette conversation : l'en-tête retire alors l'appel, Bring et le talkie,
     * et ne garde que retour, recherche et avatar (#24155). Un identifiant inconnu garde les actions.
     */
    fun hostsCall(conversationId: String): Boolean {
        if (!isActive) return false
        val hosting = this.conversationId?.takeIf { it.isNotBlank() } ?: return false
        return hosting == conversationId
    }

    /**
     * #24156 — ce que l'en-tête offre à côté de la recherche : dans la conversation de l'appel, le COMPTEUR seul
     * (toucher = retour à l'appel) ; ailleurs, Bring, talkie et appel.
     */
    fun headerOffer(conversationId: String): CallHeaderOffer =
        if (hostsCall(conversationId)) CallHeaderOffer.CounterOnly else CallHeaderOffer.AllActions

    companion object {
        val IDLE = CallHeaderSnapshot(isActive = false, conversationId = null)
    }
}

enum class CallHeaderOffer { CounterOnly, AllActions }

/** Ce que la place d'appel de l'en-tête montre (miroir de `CallHeaderPresentation`, iOS). */
sealed interface CallHeaderPresentation {
    data object None : CallHeaderPresentation
    data object Start : CallHeaderPresentation
    data object ReturnToCall : CallHeaderPresentation
    data class Rejoin(val call: ActiveCallSession) : CallHeaderPresentation

    companion object {
        fun resolve(
            snapshot: CallHeaderSnapshot,
            reconciled: ActiveCallSession?,
            canStart: Boolean,
            conversationId: String,
        ): CallHeaderPresentation {
            if (snapshot.isActive) {
                return if (snapshot.showsReturnIndicator(conversationId)) ReturnToCall else None
            }
            if (reconciled != null) return Rejoin(reconciled)
            return if (canStart) Start else None
        }

        /** Le serveur n'est sondé que si la pile locale ne sait pas déjà : une course pourrait la contredire. */
        fun shouldReconcile(snapshot: CallHeaderSnapshot): Boolean = !snapshot.isActive
    }
}
