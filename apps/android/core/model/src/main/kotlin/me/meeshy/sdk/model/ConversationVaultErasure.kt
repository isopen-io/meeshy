package me.meeshy.sdk.model

/**
 * **Qui peut faire vider le coffre d'une conversation chiffrée de bout en bout** (#24409, suite de #24341). Vider le
 * coffre d'une conversation est l'effacement le plus large qui existe sur l'appareil : tous ses clairs partent, et le
 * clair d'un message e2ee n'existe nulle part ailleurs.
 *
 * `conversation:deleted`, `conversation:closed` et `conversation:obsoleted` sont des ANNONCES de la passerelle : aucun
 * membre ne les signe. Elles retirent la conversation de l'interface, jamais ses clairs. Seul le geste de CET
 * utilisateur sur CET appareil (« Supprimer pour moi », « Terminer pour tous ») vide le coffre, une fois que la
 * passerelle a répondu à SA demande : refusé, le geste se rétablit avec ses clairs (#14656).
 *
 * L'écho socket de mon propre geste est une annonce comme une autre : rien ne le distingue de celle qu'un serveur
 * compromis fabriquerait. C'est la réponse à ma requête qui efface, jamais l'écho.
 *
 * Modèle de menace : serveur compromis, qui annoncerait une suppression ou une fermeture pour détruire la seule copie
 * des clairs. Hors du modèle : mes AUTRES appareils gardent leurs clairs après mon geste, tant qu'aucun signal chiffré
 * ne le leur porte.
 */
object ConversationVaultErasure {

    enum class Origin {
        /** Un événement socket ou une page servie : non authentifié. */
        SERVER_ANNOUNCEMENT,

        /** Le geste de cet utilisateur sur cet appareil. */
        OWN_GESTURE,
    }

    /**
     * La passerelle répond à MA demande que la conversation n'existe déjà plus : 410, ou un 404 qui porte SON code (un
     * 404 nu vient d'un mandataire, il se rejoue). Le geste est fait.
     */
    fun alreadyApplied(httpStatus: Int?, errorCode: String?): Boolean {
        val status = httpStatus ?: return false
        return status == HTTP_GONE || (status == HTTP_NOT_FOUND && errorCode != null && errorCode != "HTTP_$HTTP_NOT_FOUND")
    }

    /**
     * Le coffre de la conversation se vide-t-il ? Jamais sur une annonce, quelle qu'en soit la forme. Sur mon geste,
     * dès que la passerelle l'a [accepted] ou le dit déjà fait ; ni sur un refus, ni sur une coupure.
     */
    fun erases(origin: Origin, accepted: Boolean, httpStatus: Int? = null, errorCode: String? = null): Boolean =
        origin == Origin.OWN_GESTURE && (accepted || alreadyApplied(httpStatus, errorCode))

    private const val HTTP_GONE = 410
    private const val HTTP_NOT_FOUND = 404
}
