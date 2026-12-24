package me.meeshy.sdk.conversation

import me.meeshy.sdk.socket.ConversationPeekingReporter
import me.meeshy.sdk.socket.ConversationViewingReporter
import javax.inject.Inject
import javax.inject.Singleton

/**
 * Le passage d'« épie » à « est dans la conversation » (#26259) quand le lecteur agit DEPUIS un aperçu, sans ouvrir
 * l'écran : écrire, c'est entrer. L'épiage s'arrête, le regard s'annonce, et la lecture normale s'applique.
 */
@Singleton
class ConversationPeekEntry @Inject constructor(
    private val peeking: ConversationPeekingReporter,
    private val viewing: ConversationViewingReporter,
    private val conversations: ConversationRepository,
) {
    fun enter(conversationId: String) {
        peeking.conversationEntered(conversationId)
        viewing.conversationOpened(conversationId)
    }

    suspend fun markRead(conversationId: String) {
        conversations.markReadOptimistic(conversationId)
    }

    /** L'aperçu où l'on était entré se ferme : on n'y est plus. */
    fun leave(conversationId: String) {
        viewing.conversationClosed(conversationId)
    }
}
