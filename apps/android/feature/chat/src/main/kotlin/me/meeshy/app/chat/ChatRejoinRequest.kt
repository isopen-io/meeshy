package me.meeshy.app.chat

import me.meeshy.sdk.model.call.ActiveCallSession
import me.meeshy.sdk.model.call.HeaderCallEntry

/**
 * Rejoindre depuis le fil un appel encore vivant (#23745) : l'identifiant serveur de l'appel et la même demande qu'un
 * appel lancé du fil ([ChatCallRequest.of], la règle unique) — le média de la session, et la conversation de groupe
 * que le fil connaît sans réseau, si bien que l'écran d'appel la remet au maillage dès son ouverture.
 */
data class ChatRejoinRequest(val callId: String, val call: ChatCallRequest) {
    companion object {
        fun of(callEntry: HeaderCallEntry?, session: ActiveCallSession, peerName: String): ChatRejoinRequest =
            ChatRejoinRequest(callId = session.id, call = ChatCallRequest(peerName = peerName, isVideo = session.isVideo, isGroupConversation = false))
    }
}
