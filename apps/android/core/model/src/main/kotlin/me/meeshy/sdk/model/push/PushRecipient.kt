package me.meeshy.sdk.model.push

/**
 * À qui un push est destiné, au regard du compte connecté sur l'appareil (#13567). La passerelle nomme le destinataire
 * (`recipientUserId`) ; un appareil dont le compte est parti hors ligne garde son jeton FCM rattaché à ce compte, donc
 * un push peut viser un autre compte que celui connecté — ou personne, quand nul n'est connecté.
 */
public enum class PushRecipient {
    /** Le push nomme le compte connecté. */
    SELF,

    /**
     * Le push nomme un AUTRE compte enregistré sur l'appareil (#21303) : sa bannière s'affiche, marquée de son
     * destinataire, et rien d'autre — ni écriture, ni action, ni consommation sous la session active.
     */
    OTHER_ACCOUNT,

    /** Le push nomme un compte que l'appareil ne connaît pas : ni écriture, ni bannière. */
    FOREIGN,

    /** Une passerelle antérieure ne nomme personne : le comportement d'avant tient (rétrocompatibilité). */
    UNNAMED,
    ;

    public companion object {
        public fun of(
            recipientUserId: String?,
            signedInUserId: String?,
            savedAccountIds: Collection<String> = emptySet(),
        ): PushRecipient = when {
            recipientUserId == null -> UNNAMED
            recipientUserId == signedInUserId -> SELF
            recipientUserId in savedAccountIds -> OTHER_ACCOUNT
            else -> FOREIGN
        }
    }
}
