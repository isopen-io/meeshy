package me.meeshy.sdk.conversation

import dagger.Binds
import dagger.Module
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import dagger.multibindings.IntoSet
import me.meeshy.sdk.model.ApiConversation
import me.meeshy.sdk.session.PerAccountCache
import javax.inject.Inject
import javax.inject.Singleton

/**
 * #21923 — ce qu'un fil peint à sa première image, comme iOS qui reçoit la conversation de la ligne touchée : la
 * conversation telle que le cache l'a déjà décodée (la liste la tient), et la dernière fenêtre de messages que le
 * fil a montrée. Lu SANS suspension par l'écran qui s'ouvre ; le disque et le réseau ne font ensuite que compléter.
 *
 * Bornée ([MAX_CONVERSATIONS], [MAX_WINDOWS], les plus récemment touchées restent) et vidée à la déconnexion
 * ([PerAccountCache]) : rien d'un compte ne se peint chez le suivant. Elle ne garde que ce que Room sert déjà —
 * jamais un clair de bout en bout, qui ne vit qu'au coffre et que le fil n'y dépose pas.
 */
@Singleton
class ConversationOpeningMemory @Inject constructor() : PerAccountCache {

    private val conversations = BoundedRecency<ApiConversation>(MAX_CONVERSATIONS)
    private val windows = BoundedRecency<List<LocalMessage>>(MAX_WINDOWS)

    /** #22174 — la dernière liste entière lue du cache, dans son ordre : la première image de la liste la peint. */
    @Volatile
    private var lastList: List<ApiConversation> = emptyList()

    fun rememberConversations(served: List<ApiConversation>) {
        lastList = served
        served.forEach(::rememberConversation)
    }

    fun rememberConversation(conversation: ApiConversation) = conversations.put(conversation.id, conversation)

    fun conversation(id: String): ApiConversation? = conversations[id]

    fun list(): List<ApiConversation> = lastList

    fun rememberWindow(conversationId: String, messages: List<LocalMessage>) {
        if (messages.isEmpty()) windows.remove(conversationId) else windows.put(conversationId, messages)
    }

    fun window(conversationId: String): List<LocalMessage>? = windows[conversationId]

    override suspend fun clear() {
        lastList = emptyList()
        conversations.clear()
        windows.clear()
    }

    private class BoundedRecency<V>(private val capacity: Int) {
        private val entries = object : LinkedHashMap<String, V>(capacity, LOAD_FACTOR, true) {
            override fun removeEldestEntry(eldest: MutableMap.MutableEntry<String, V>?): Boolean = size > capacity
        }

        @Synchronized fun put(key: String, value: V) {
            entries[key] = value
        }

        @Synchronized operator fun get(key: String): V? = entries[key]

        @Synchronized fun remove(key: String) {
            entries.remove(key)
        }

        @Synchronized fun clear() = entries.clear()
    }

    companion object {
        /** Une liste de conversations tient en général bien moins ; au-delà, les moins récemment lues partent. */
        const val MAX_CONVERSATIONS = 500

        /** Les fils récemment ouverts ; une fenêtre fait au plus quelques dizaines de messages déjà décodés. */
        const val MAX_WINDOWS = 12

        private const val LOAD_FACTOR = 0.75f
    }
}

@Module
@InstallIn(SingletonComponent::class)
internal abstract class ConversationOpeningMemoryModule {
    @Binds
    @IntoSet
    abstract fun accountCache(memory: ConversationOpeningMemory): PerAccountCache
}
