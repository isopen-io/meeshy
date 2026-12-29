package me.meeshy.app.sync

import dagger.Binds
import dagger.Module
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import javax.inject.Inject
import javax.inject.Singleton
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.flow.map
import me.meeshy.sdk.conversation.ConversationRepository
import me.meeshy.sdk.lock.ConversationLockStore
import me.meeshy.sdk.lock.sealsContentOf
import me.meeshy.sdk.model.TypingEvent
import me.meeshy.sdk.notification.ActiveConversationStore
import me.meeshy.sdk.outbox.OfflineQueuePillProviding
import me.meeshy.sdk.outbox.OutboxPendingIndicator
import me.meeshy.sdk.session.SessionRepository
import me.meeshy.sdk.socket.MessageSocketManager
import me.meeshy.ui.component.chrome.SyncPillDockRegistry

/** L'horloge murale de la pastille : les horloges des lignes de l'outbox sont des instants UNIX. */
fun interface SyncPillClock {
    fun nowMs(): Long
}

/** Ce que la pastille lit des frappes d'amis : une couture, pour que le ViewModel se teste sans socket. */
interface SyncPillTypingSource {
    val started: Flow<TypingEvent>
    val stopped: Flow<TypingEvent>

    /** Un message de X prouve qu'il a fini d'écrire : (conversation, expéditeur). */
    val sent: Flow<Pair<String, String>>
    val selfId: String?

    /** La conversation à l'écran : sa frappe se voit déjà dans le fil, la pastille la tait. */
    val openConversationId: Flow<String?>

    /** Le type de chaque conversation en cache (`direct`, `group`, `community`…) : OÙ l'on écrit (#25340). */
    val conversationTypes: Flow<Map<String, String>> get() = flowOf(emptyMap())

    /** Une conversation protégée par un code ne se signale pas app ouverte : sa frappe se tait aussi (#26802). */
    fun isProtected(conversationId: String): Boolean = false

    /** Les conversations à code, à chaque changement : en protéger une où l'on écrit la tait aussitôt. */
    val protectedConversationIds: Flow<Set<String>> get() = flowOf(emptySet())
}

@Singleton
class SocketSyncPillTypingSource @Inject constructor(
    private val sockets: MessageSocketManager,
    private val session: SessionRepository,
    private val active: ActiveConversationStore,
    private val conversations: ConversationRepository,
    private val locks: ConversationLockStore,
) : SyncPillTypingSource {
    override val started: Flow<TypingEvent> = sockets.typingStarted
    override val stopped: Flow<TypingEvent> = sockets.typingStopped
    override val sent: Flow<Pair<String, String>> = sockets.messageReceived.map { message ->
        message.conversationId to (message.senderId ?: message.sender?.resolvedUserId.orEmpty())
    }
    override val selfId: String? get() = session.currentUserId
    override val openConversationId: Flow<String?> = active.conversationId
    override val conversationTypes: Flow<Map<String, String>> =
        conversations.cachedConversations().map { list -> list.associate { it.id to it.type } }.distinctUntilChanged()

    override fun isProtected(conversationId: String): Boolean = locks.sealsContentOf(conversationId)
    override val protectedConversationIds: Flow<Set<String>> = locks.lockedConversationIdsFlow
}

@Singleton
class SyncPillDockHolder @Inject constructor() {
    val registry: SyncPillDockRegistry = SyncPillDockRegistry()
}

@Module
@InstallIn(SingletonComponent::class)
internal interface SyncPillSourcesModule {
    @Binds
    fun bindQueue(impl: OutboxPendingIndicator): OfflineQueuePillProviding

    @Binds
    fun bindTypingSource(impl: SocketSyncPillTypingSource): SyncPillTypingSource

    companion object {
        @dagger.Provides
        @Singleton
        fun provideClock(): SyncPillClock = SyncPillClock { System.currentTimeMillis() }
    }
}
