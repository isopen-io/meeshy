package me.meeshy.sdk.model

/**
 * **Ce que la passerelle ANNONCE en clair sur une ligne chiffrée de bout en bout n'est jamais tenu pour vrai** (#24341,
 * #24343). En bout en bout, réagir et épingler voyagent en signaux chiffrés (#13142) : la passerelle n'en sait rien, ses
 * routes en clair y répondent `409 E2EE_SIGNAL_CHANNEL_REQUIRED`. Un `reaction:added`, un `message:pinned` ou un résumé
 * servi qui vise une telle ligne ne vient donc d'aucun membre.
 *
 * Modèle de menace : serveur compromis, qui fabrique la réaction ou l'épingle du correspondant. Jumelle sortante :
 * [PlainSignalAdmission] (ce que CET appareil n'envoie pas en clair).
 */
object ServedSignalAdmission {

    /**
     * Une réaction ou une épingle annoncée en clair s'applique-t-elle à [row] ? Jamais à une ligne scellée
     * ([EndToEndRegime.sealsRow] : avec ou SANS son mode), ni à aucune ligne d'une conversation apprise chiffrée
     * ([conversationSealed]) : écrite avant l'activation, elle reçoit désormais ses gestes par le canal des signaux. Une
     * ligne encore inconnue (`null`) se juge sur la conversation seule ; elle se rejuge à son arrivée.
     */
    fun applies(conversationSealed: Boolean, row: ApiMessage?): Boolean =
        !conversationSealed && (row == null || !EndToEndRegime.sealsRow(row))

    /**
     * Un message servi pour la PREMIÈRE fois : scellé, ou rangé dans une conversation apprise chiffrée, il entre sans les
     * réactions ni l'épingle que la charge lui prête. Un message en clair d'une conversation en clair les garde.
     */
    fun firstServed(message: ApiMessage, conversationSealed: Boolean): ApiMessage {
        if (applies(conversationSealed, message)) return message
        val bare = message.copy(
            reactionSummary = null,
            reactionRows = null,
            currentUserReactions = null,
            reactionCount = null,
            pinnedAt = null,
            pinnedBy = null,
        )
        return if (bare == message) message else bare
    }
}
