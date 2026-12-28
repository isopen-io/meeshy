package me.meeshy.sdk.conversation

import javax.inject.Inject
import javax.inject.Singleton
import me.meeshy.core.database.dao.MessageDao
import me.meeshy.sdk.model.chat.HeldMessageWindow

/**
 * La table Room que le fil PEINT avant tout réseau, lue pour savoir ce qui est déjà détenu. Une ligne optimiste
 * (`sendState` non nul) compte dans la fenêtre et parmi les identités tenues, jamais dans l'instant serveur le plus récent.
 */
@Singleton
internal class RoomMessagePrefetchStore @Inject constructor(
    private val messageDao: MessageDao,
    private val messages: MessageRepository,
) : MessagePrefetchStore {

    override suspend fun heldWindow(conversationId: String, limit: Int): HeldMessageWindow {
        val rows = messageDao.recentForConversation(conversationId, limit)
        return HeldMessageWindow(
            count = rows.size,
            heldIds = rows.flatMap { listOfNotNull(it.id, it.serverId) }.toSet(),
            newestServerCreatedAtMillis = rows.filter { it.sendState == null }.maxOfOrNull { it.createdAt },
            isWindowRead = messages.isWindowRead(conversationId),
        )
    }
}

/**
 * La lecture d'ouverture du fil, faite d'avance (#26651) : même requête, même écriture, même instant de fraîcheur que
 * [MessageRepository.refresh]. Le registre des régimes (#13792) et la garde du compte y sont ceux du fil.
 */
@Singleton
internal class ThreadPreloadReader @Inject constructor(
    private val messages: MessageRepository,
) : MessagePrefetchReader {

    override suspend fun preload(conversationId: String) = messages.preload(conversationId)
}
