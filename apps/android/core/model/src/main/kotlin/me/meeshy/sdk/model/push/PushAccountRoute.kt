package me.meeshy.sdk.model.push

/**
 * Le compte qu'un toucher de bannière OUVRE (#21303, miroir d'iOS `PushTapAccountRoute`, #21300). Un appareil qui tient
 * plusieurs comptes reçoit les pushs de celui qui n'est pas actif : sa conversation n'existe pas dans la session ouverte.
 */
public sealed interface PushAccountRoute {
    /** Le toucher quitte-t-il la session active (bascule ou connexion d'un autre compte) ? */
    public val leavesActiveSession: Boolean get() = false

    /** Le compte actif, ou une charge qui ne nomme pas son destinataire (passerelle antérieure) : le chemin d'avant. */
    public data object Active : PushAccountRoute

    /** Un compte enregistré qui garde sa session : on y passe sans mot de passe, puis sa destination s'ouvre. */
    public data class Kept(val accountId: String) : PushAccountRoute {
        override val leavesActiveSession: Boolean get() = true
    }

    /** Un compte enregistré sans session : sa connexion, pré-remplie — jamais sa conversation ailleurs. */
    public data class SignedOut(val accountId: String) : PushAccountRoute {
        override val leavesActiveSession: Boolean get() = true
    }

    /** Un compte que l'appareil ne connaît pas : rien ne s'ouvre. */
    public data object Unknown : PushAccountRoute

    public companion object {
        public fun resolve(
            recipientUserId: String?,
            activeUserId: String?,
            savedAccountIds: Collection<String>,
            keepsSession: (String) -> Boolean,
        ): PushAccountRoute = when {
            recipientUserId == null || recipientUserId == activeUserId -> Active
            recipientUserId !in savedAccountIds -> Unknown
            keepsSession(recipientUserId) -> Kept(recipientUserId)
            else -> SignedOut(recipientUserId)
        }
    }
}
