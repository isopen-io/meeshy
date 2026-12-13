package me.meeshy.app.chat

/**
 * Un appel lancé depuis le fil (#23632) : le nom du correspondant, le média, et la conversation de groupe que le fil
 * connaît sans réseau — l'écran d'appel la remet au maillage sans attendre la sonde. Un 1:1 (`direct`, `dm`) n'en est
 * jamais un ; une conversation pas encore lue non plus.
 */
data class ChatCallRequest(val peerName: String, val isVideo: Boolean, val isGroupConversation: Boolean) {
    companion object {
        fun of(state: ChatUiState, peerName: String, isVideo: Boolean): ChatCallRequest =
            ChatCallRequest(peerName = peerName, isVideo = isVideo, isGroupConversation = state.isGroup)
    }
}
