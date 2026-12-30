package me.meeshy.app.kernel

import androidx.compose.runtime.Immutable
import dagger.Binds
import dagger.Module
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import javax.inject.Inject
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.transformLatest
import me.meeshy.core.kernel.screen.KernelHomeChip
import me.meeshy.core.kernel.vault.KernelPhase
import me.meeshy.sdk.conversation.ConversationRepository
import me.meeshy.sdk.lock.ConversationLockStore
import me.meeshy.sdk.lock.ConversationUnlockSessionStore
import me.meeshy.sdk.lock.InMemoryConversationLockStore
import me.meeshy.sdk.lock.KernelConversations
import me.meeshy.sdk.lock.KernelDoor
import me.meeshy.sdk.lock.KernelOpening
import me.meeshy.sdk.model.ApiConversation
import me.meeshy.sdk.model.listRankAt
import me.meeshy.sdk.net.NetworkResult
import me.meeshy.sdk.session.SessionRepository

/** Un chat rangé. Sans [conversation], il n'a pas pu être lu : sa ligne reste, et peut encore sortir du Kernel. */
@Immutable
internal data class KernelChatRow(val id: String, val conversation: ApiConversation?)

/** Où se lisent les chats rangés : le cache de la liste, puis le serveur pour ce qu'il n'a pas. */
interface KernelChatFinder {
    val readerId: String?
    suspend fun cached(conversationId: String): ApiConversation?
    suspend fun fetch(conversationId: String): ApiConversation?

    object None : KernelChatFinder {
        override val readerId: String? = null
        override suspend fun cached(conversationId: String): ApiConversation? = null
        override suspend fun fetch(conversationId: String): ApiConversation? = null
    }
}

class RepositoryKernelChatFinder @Inject constructor(
    private val conversations: ConversationRepository,
    private val sessions: SessionRepository,
) : KernelChatFinder {
    override val readerId: String? get() = sessions.currentUser.value?.id
    override suspend fun cached(conversationId: String): ApiConversation? = conversations.cachedById(conversationId)
    override suspend fun fetch(conversationId: String): ApiConversation? =
        (conversations.getById(conversationId) as? NetworkResult.Success)?.data
}

/**
 * **Les chats rangés dans le Kernel** (#26785, miroir de `KernelChatsShelf` et `KernelChatOpening` d'iOS). Le Kernel ouvert
 * vaut leur code, pour UNE ouverture ; effacé ou jamais créé, il les rend, protégés de nouveau par leur code.
 */
class KernelChatShelf @Inject constructor(
    private val locks: ConversationLockStore,
    private val kernel: KernelConversations,
    private val door: KernelDoor,
    private val finder: KernelChatFinder,
) {
    private val mutableAsked = MutableStateFlow<KernelOpening?>(null)

    /** Ce pour quoi cet écran s'est ouvert ; `null` : on l'ouvre pour lui-même. */
    internal val asked: StateFlow<KernelOpening?> = mutableAsked.asStateFlow()

    internal val opensOn: KernelHomeChip
        get() = if (asked.value == KernelOpening.Chats) KernelHomeChip.CHATS else KernelHomeChip.HOME

    internal val readerId: String? get() = finder.readerId

    /** Le plus récent d'abord ; ce que le cache n'a pas se demande au serveur, sans retenir le reste. */
    @OptIn(ExperimentalCoroutinesApi::class)
    internal val rows: Flow<List<KernelChatRow>> = locks.shelterFlow.map { it.kernelIds }.distinctUntilChanged().transformLatest { ids ->
        val known = ids.mapNotNull { finder.cached(it) }
        emit(rowsOf(ids, known, readerId))
        val missing = ids - known.mapTo(HashSet()) { it.id }
        if (missing.isNotEmpty()) emit(rowsOf(ids, known + missing.mapNotNull { finder.fetch(it) }, readerId))
    }

    /** L'écran du Kernel paraît : il prend la demande en cours. Le panneau d'ajout, lui, n'en sert aucune. */
    internal fun presented() {
        if (mutableAsked.value == null) mutableAsked.value = door.awaited.value
    }

    /** Refermé sans avoir servi la demande, le Kernel l'oublie : le rouvrir ne ramène pas au chat. */
    internal fun closed() {
        mutableAsked.value?.let(door::forget)
        mutableAsked.value = null
    }

    /** Le Kernel de ce compte n'existe pas, ou plus : ce qu'il rangeait serait introuvable. */
    internal fun phaseRead(phase: KernelPhase) {
        if (isGone(phase)) kernel.release()
    }

    /**
     * Le chat demandé d'ailleurs, à ouvrir maintenant, une seule fois. Rendu par un Kernel disparu, il n'est pas admis : il
     * redemandera son propre code.
     */
    internal fun handOver(phase: KernelPhase): String? {
        phaseRead(phase)
        val chat = (mutableAsked.value as? KernelOpening.Chat)?.conversationId ?: return null
        if (!handsOver(phase, keepsChat = locks.shelter.isInKernel(chat))) return null
        kernel.admit(chat)
        closed()
        return chat
    }

    /** Un chat touché dans « Chats » ; `false` : il n'est plus rangé ici, il ne s'ouvre pas sans son code. */
    internal fun admit(conversationId: String): Boolean = kernel.admit(conversationId)

    /** `false` : le coffre a refusé, le chat est resté. */
    internal fun takeOut(conversationId: String): Boolean {
        kernel.takeOut(conversationId)
        return !locks.shelter.isInKernel(conversationId)
    }

    internal companion object {
        /** Un serveur qui ne répond pas ne dit pas que le Kernel n'existe plus. */
        fun isGone(phase: KernelPhase): Boolean = phase is KernelPhase.Intro || phase is KernelPhase.Destroyed

        /** Absent de ce serveur, le Kernel ne range plus rien : le chat part aussi. Une panne passagère, elle, le garde. */
        fun handsOver(phase: KernelPhase, keepsChat: Boolean): Boolean = when (phase) {
            KernelPhase.Open -> true
            KernelPhase.Unavailable, KernelPhase.Intro, is KernelPhase.Destroyed -> !keepsChat
            KernelPhase.Loading, is KernelPhase.Failed, is KernelPhase.Locked, is KernelPhase.PausedUntil -> false
        }

        fun rowsOf(ids: Set<String>, conversations: List<ApiConversation>, readerId: String? = null): List<KernelChatRow> {
            val known = conversations.filter { it.id in ids }.sortedByDescending { it.listRankAt(readerId) }
            val missing = (ids - known.mapTo(HashSet()) { it.id }).sorted()
            return known.map { KernelChatRow(it.id, it) } + missing.map { KernelChatRow(it, null) }
        }

        /** Sans coffre de verrous : aucun chat rangé, aucune demande. */
        fun empty(): KernelChatShelf {
            val locks = InMemoryConversationLockStore()
            return KernelChatShelf(locks, KernelConversations(locks, ConversationUnlockSessionStore()), KernelDoor(), KernelChatFinder.None)
        }
    }
}

@Module
@InstallIn(SingletonComponent::class)
internal interface KernelChatShelfModule {
    @Binds
    fun bindFinder(impl: RepositoryKernelChatFinder): KernelChatFinder
}
