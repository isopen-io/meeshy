package me.meeshy.sdk.model.call

/**
 * #25359 — qui, dans l'appel, a perdu son réseau et revient (`call:peer-reconnecting`), PAR PERSONNE.
 *
 * Les pairs se retrouvent par `userId`, jamais par `participantId` : celui de `call:peer-reconnecting` est
 * `CallParticipant.participantId` (résolu par la garde du serveur), celui de `call:participant-left` est l'identifiant de
 * la ligne — deux valeurs que rien n'égale. Un cadre sans `userId` ne nomme personne, il est inerte.
 *
 * L'état se lève à `call:peer-reconnected`, à son retour par un nouveau `call:join` (`call:participant-joined`, que la
 * passerelle ne double d'aucun `peer-reconnected`), au départ du pair (`call:participant-left`), à la fin de l'appel (le
 * contrôleur repart d'un registre vide), et seul au bout de la grâce du SERVEUR si rien ne vient : c'est le contrôleur
 * qui l'arme, par pair, et chaque tentative la réarme (`CallPeerReconnectionGrace`, `:feature:calls`).
 */
data class CallPeerReconnectionLedger(val reconnecting: Set<String> = emptySet()) {

    val isAnyReconnecting: Boolean get() = reconnecting.isNotEmpty()

    fun isReconnecting(userId: String): Boolean = userId in reconnecting

    fun reconnecting(userId: String?): CallPeerReconnectionLedger =
        userId.nameable()?.let { copy(reconnecting = reconnecting + it) } ?: this

    fun reconnected(userId: String?): CallPeerReconnectionLedger =
        userId.nameable()?.let { copy(reconnecting = reconnecting - it) } ?: this

    fun participantLeft(userId: String?): CallPeerReconnectionLedger = reconnected(userId)

    private fun String?.nameable(): String? = this?.takeIf { it.isNotBlank() }
}
