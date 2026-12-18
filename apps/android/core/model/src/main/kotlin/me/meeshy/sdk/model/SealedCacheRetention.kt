package me.meeshy.sdk.model

import me.meeshy.sdk.model.ConversationVaultErasure.Origin

/**
 * **Ce qu'une annonce de la passerelle a le droit de RETIRER du cache d'une conversation scellée** (#24493, suite de
 * #24341 et #24409). `message:hidden-for-me`, `conversation:deleted`, `conversation:closed` et `conversation:obsoleted`
 * ne sont signés par personne. Sur une ligne ou un fil scellés, ils masquent (magasin des masqués, ligne de la liste
 * retirée) et ne retirent aucune ligne : une ligne retirée emporte l'accès à son clair, que seul le coffre de cet appareil
 * détient. Le geste de CET appareil ([Origin.OWN_GESTURE]) retire.
 *
 * Modèle de menace : serveur compromis, qui annoncerait un masquage ou une suppression pour faire disparaître des messages
 * qu'il ne peut ni lire ni resservir.
 */
object SealedCacheRetention {

    /** Une ligne encore inconnue (`null`) se juge sur la conversation seule. */
    fun dropsRow(origin: Origin, conversationSealed: Boolean, row: ApiMessage?): Boolean =
        origin == Origin.OWN_GESTURE || (!conversationSealed && (row == null || !EndToEndRegime.sealsRow(row)))

    fun dropsThread(origin: Origin, conversationSealed: Boolean): Boolean =
        origin == Origin.OWN_GESTURE || !conversationSealed
}
