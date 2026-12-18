package me.meeshy.sdk.e2ee.libsignal

import javax.inject.Inject
import javax.inject.Singleton
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.filter
import kotlinx.coroutines.flow.map
import me.meeshy.core.database.dao.MessageDao
import me.meeshy.core.database.entity.MessageEntity
import me.meeshy.sdk.conversation.MessageDeltaApplier
import me.meeshy.sdk.conversation.MessageRepository
import me.meeshy.sdk.model.ApiMessage
import me.meeshy.sdk.model.MessageConsumedEvent
import me.meeshy.sdk.model.MessagePinChanged
import me.meeshy.sdk.model.MessageRemoved
import me.meeshy.sdk.model.ObjectIdGuard
import me.meeshy.sdk.model.TypingEvent
import me.meeshy.sdk.net.MeeshyApi
import me.meeshy.sdk.reaction.ReactionRowStore
import me.meeshy.sdk.session.SessionRepository
import me.meeshy.sdk.socket.MessageSocketManager

/**
 * Un signal appliqué écrit par les MÊMES chemins que l'événement en clair qu'il remplace (#14618) : une seule règle par geste.
 * Il les prend comme AUTHENTIFIÉ (#24341) : lui seul vide le coffre et atteint une ligne chiffrée.
 */
@Singleton
internal class RoomEndToEndSignalStore @Inject constructor(
    private val messageDao: MessageDao,
    private val deltas: MessageDeltaApplier,
    private val rows: ReactionRowStore,
    private val messages: MessageRepository,
    private val session: SessionRepository,
    private val socket: MessageSocketManager,
) : EndToEndGestureStore {

    override suspend fun conversationOf(messageId: String): String? = row(messageId)?.conversationId

    override suspend fun acknowledged(messageId: String): ApiMessage? {
        val row = row(messageId) ?: return null
        val servedId = row.serverId ?: row.id.takeUnless(ObjectIdGuard::isLocalId) ?: return null
        return MeeshyApi.json.decodeFromString<ApiMessage>(row.payload).copy(id = servedId)
    }

    override suspend fun hideAwaitingConfirmation(messageId: String, deletedAtIso: String) {
        messages.markDeleted(messageId, deletedAtIso)
    }

    override suspend fun restore(snapshot: ApiMessage) {
        messages.markUndeleted(snapshot.id, snapshot)
    }

    override suspend fun giveBack(messageId: String) {
        messages.markUndeleted(messageId)
    }

    private suspend fun row(messageId: String): MessageEntity? = messageDao.find(messageId) ?: messageDao.findByServerId(messageId)

    override suspend fun markDeleted(messageId: String, conversationId: String, deletedAtIso: String) {
        deltas.applyAuthenticated(MessageRemoved(messageId, conversationId, deletedAt = deletedAtIso), session.currentUserId)
    }

    /** Par le chemin d'une ANNONCE : la ligne se masque, le coffre garde le clair. */
    override suspend fun maskDeleted(messageId: String, conversationId: String, deletedAtIso: String) {
        deltas.apply(MessageRemoved(messageId, conversationId, deletedAt = deletedAtIso), session.currentUserId)
    }

    override fun arrivals(messageIds: Set<String>): Flow<Unit> =
        messageDao.observeKnownCount(messageIds.toList()).distinctUntilChanged().filter { it > 0 }.map { }

    /** Le clair quitte le coffre même sans ligne ; l'enveloppe « ouverte », elle, attend la ligne. */
    override suspend fun markViewOnceOpened(messageId: String, conversationId: String, openedBy: String): Boolean {
        val known = row(messageId) != null
        deltas.applyAuthenticated(MessageConsumedEvent(messageId, conversationId, userId = openedBy, viewOnceCount = 1), session.currentUserId)
        return known
    }

    /** Le compteur ne suit que si la LIGNE a bougé : rejouer le même signal ne compte jamais deux fois. */
    override suspend fun react(messageId: String, conversationId: String, emoji: String, adding: Boolean, userId: String): ReactionWrite {
        if (row(messageId) == null) return ReactionWrite.NO_ROW
        val moved = rows.record(messageId, emoji, adding, participantId = null, ownerUserId = userId, currentUserId = session.currentUserId, aggregate = null)
        if (!moved) return ReactionWrite.UNCHANGED
        messages.applyReactionDelta(messageId, emoji, if (adding) 1 else -1)
        return ReactionWrite.MOVED
    }

    override suspend fun pin(messageId: String, conversationId: String, pinnedAtIso: String?, pinnedBy: String?): Boolean {
        if (row(messageId) == null) return false
        deltas.applyAuthenticated(MessagePinChanged(messageId, conversationId, pinnedAtIso != null, pinnedAtIso, pinnedBy), session.currentUserId)
        return true
    }

    override fun typing(conversationId: String, userId: String, active: Boolean) {
        socket.deliverEndToEndTyping(TypingEvent(conversationId = conversationId, userId = userId), active)
    }
}
