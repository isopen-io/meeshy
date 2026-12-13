package me.meeshy.app.chat

import me.meeshy.sdk.model.call.HeaderCallEntry

/**
 * Un appel lancé depuis le fil (#23632) : le nom du correspondant, le média, et la conversation de groupe que le fil
 * connaît sans réseau — l'écran d'appel la remet au maillage sans attendre la sonde. Elle se lit sur l'entrée d'appel
 * de la conversation ouverte ([HeaderCallEntry], qui appelle la conversation et non un pair) : un 1:1 (`direct`, `dm`)
 * n'en est jamais une, une conversation pas encore lue non plus.
 */
data class ChatCallRequest(val peerName: String, val isVideo: Boolean, val isGroupConversation: Boolean) {
    companion object {
        fun of(callEntry: HeaderCallEntry?, peerName: String, isVideo: Boolean): ChatCallRequest =
            ChatCallRequest(peerName = peerName, isVideo = isVideo, isGroupConversation = callEntry?.callee == HeaderCallEntry.Callee.Conversation)
    }
}
