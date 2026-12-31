package me.meeshy.app.conversations

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.receiveAsFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import me.meeshy.sdk.lock.ConversationLockStore
import me.meeshy.sdk.lock.KernelConversations
import me.meeshy.sdk.lock.KernelOpening
import me.meeshy.sdk.lock.KernelReadiness
import me.meeshy.sdk.model.ApiConversation
import me.meeshy.sdk.model.ConversationFilter
import me.meeshy.sdk.model.conversationlist.ConversationFilterComposition
import me.meeshy.sdk.model.conversationlist.ConversationPullReveal
import me.meeshy.sdk.model.conversationlist.ConversationShelf
import me.meeshy.sdk.theme.displayTitle

/** Ce que les entrées de rangement disent une fois. */
internal sealed interface ConversationShelfNotice {
    /** Le code des chats protégés vient d'être tapé : le champ est vidé, leur entrée paraît. */
    data object CodeTyped : ConversationShelfNotice

    /** Dit au moment où le chat quitte la liste : sans ce mot, il aurait l'air perdu. */
    data class Protected(val name: String, val byCode: Boolean) : ConversationShelfNotice

    data class MovedToKernel(val name: String) : ConversationShelfNotice

    data object NeedsKernel : ConversationShelfNotice

    data object KernelRefused : ConversationShelfNotice

    /** Le coffre des codes est perdu pour de bon : les chats protégés sont revenus dans la liste, sans leur code. */
    data object LocksLost : ConversationShelfNotice
}

/**
 * Ce que la liste range à part, au-dessus de World (#26785, miroir de `ConversationShelfModel` d'iOS) : les entrées que
 * les tirages montrent, « Chats protégés » ouvert ou fermé, et le passage d'un chat au Kernel. Les règles vivent dans
 * `:core:model` ; ce collaborateur n'en porte que le « quand ». [reveal] est un flux à part : tirer la liste ne
 * recompose pas ses rangées.
 */
internal class ConversationListShelves(
    private val scope: CoroutineScope,
    private val state: MutableStateFlow<ConversationListUiState>,
    private val conversations: () -> List<ApiConversation>,
    private val lockStore: ConversationLockStore,
    private val kernel: KernelConversations,
    private val deps: ConversationShelfDeps,
    private val clearSearch: () -> Unit,
    private val onLocksRead: () -> Unit,
    private val onPutAway: () -> Unit = {},
    /** Présente la feuille du code d'un chat, avant de le ranger dans le Kernel (#26897). */
    private val askKernelCode: (String) -> Unit = {},
) {
    private val mutableReveal = MutableStateFlow(ConversationPullReveal())
    val reveal: StateFlow<ConversationPullReveal> = mutableReveal.asStateFlow()

    private val noticeChannel = Channel<ConversationShelfNotice>(Channel.BUFFERED)
    val notices: Flow<ConversationShelfNotice> = noticeChannel.receiveAsFlow()

    private var codeCheck: Job? = null

    fun start() {
        scope.launch { combine(lockStore.shelterFlow, lockStore.asksProtectedCode, ::Pair).collect { readLocks() } }
        scope.launch { deps.gate.isOffered.collect { offered -> state.update { it.copy(offersKernel = offered) } } }
        // L'app rendue à quelqu'un d'autre ne montre plus ce qui était rangé.
        scope.launch { deps.foreground.left.collect { putAway() } }
    }

    /** Un tirage : l'entrée suivante paraît. Rend `true` quand la liste doit aussi s'actualiser. */
    fun notePull(): Boolean {
        val open = if (state.value.scope.showsProtected) ConversationShelf.PROTECTED else null
        val pull = mutableReveal.value.pulled(deps.nowMillis(), offered(), open)
        mutableReveal.value = pull.reveal
        if (pull.refreshes) scope.launch { deps.gate.revalidate() }
        return pull.refreshes
    }

    /** Chemin chaud du défilement : n'écrit qu'une fois, quand la suite se rompt. */
    fun noteScroll(depthDp: Float) {
        val current = mutableReveal.value
        val next = current.scrolledTo(depthDp)
        if (next !== current) mutableReveal.value = next
    }

    fun onTap(shelf: ConversationShelf) {
        if (shelf == ConversationShelf.KERNEL) return deps.door.open(KernelOpening.Chats)
        val opens = ConversationShelf.open(state.value.scope, state.value.selectedFilters) != shelf
        show(
            protected = shelf == ConversationShelf.PROTECTED && opens,
            filters = if (shelf == ConversationShelf.ARCHIVES && opens) ARCHIVES_ONLY else ConversationFilterComposition.neutral,
        )
    }

    fun putAway() {
        codeCheck?.cancel()
        mutableReveal.value = ConversationPullReveal()
        onPutAway()
        if (state.value.scope.showsProtected) show(protected = false, filters = state.value.selectedFilters)
    }

    /** Un temps de pause : un mot plus long que le code ne le tape pas en passant. */
    fun onQueryChanged(text: String) {
        codeCheck?.cancel()
        if (text.isBlank() || !lockStore.asksProtectedCode.value) return
        codeCheck = scope.launch {
            delay(CODE_PAUSE_MILLIS)
            if (!isCode(text)) return@launch
            mutableReveal.update { it.protectedCodeTyped() }
            noticeChannel.trySend(ConversationShelfNotice.CodeTyped)
            clearSearch()
        }
    }

    suspend fun isCode(text: String): Boolean =
        lockStore.asksProtectedCode.value && withContext(deps.codeCheck) { lockStore.isProtectedCode(text) }

    fun noteProtected(conversationId: String) {
        val name = titleOf(conversationId) ?: return
        noticeChannel.trySend(ConversationShelfNotice.Protected(name, byCode = lockStore.asksProtectedCode.value))
    }

    fun noteLocksLost() {
        noticeChannel.trySend(ConversationShelfNotice.LocksLost)
    }

    /**
     * « Kernel », au bord de tête d'un chat protégé : son code se demande d'abord (#26897). Sans Kernel, on mène à sa
     * création, sans demander un code pour rien ; un serveur muet ne range rien.
     */
    fun requestKernel(conversationId: String) {
        if (conversationId !in state.value.scope.shelter.protectedIds) return
        scope.launch {
            when (deps.gate.readiness()) {
                KernelReadiness.READY -> if (state.value.scope.showsProtected) askKernelCode(conversationId)
                KernelReadiness.NEEDS_KERNEL -> {
                    noticeChannel.trySend(ConversationShelfNotice.NeedsKernel)
                    openKernel()
                }
                KernelReadiness.UNKNOWN -> noticeChannel.trySend(ConversationShelfNotice.KernelRefused)
            }
        }
    }

    /** Le code du chat vient d'être accepté. */
    fun moveToKernel(conversationId: String) {
        val name = titleOf(conversationId)
        val notice = if (name != null && kernel.moveIn(conversationId)) ConversationShelfNotice.MovedToKernel(name) else ConversationShelfNotice.KernelRefused
        noticeChannel.trySend(notice)
    }

    fun openKernel() = deps.door.open(KernelOpening.Chats)

    private fun readLocks() {
        val held = conversations()
        val shelter = lockStore.shelterOf(held)
        state.update { it.sheltering(shelter).withVisible(held) }
        onLocksRead()
        if (lockStore.asksProtectedCode.value && !state.value.scope.showsProtected) {
            mutableReveal.update { it.forgettingProtectedPull() }
        }
    }

    private fun show(protected: Boolean, filters: Set<ConversationFilter>) {
        val closes = state.value.scope.showsProtected && !protected
        state.update {
            it.copy(scope = it.scope.copy(showsProtected = protected), selectedFilters = filters).withVisible(conversations())
        }
        if (closes && lockStore.asksProtectedCode.value) mutableReveal.update { it.hidingProtected() }
    }

    private fun offered(): List<ConversationShelf> = ConversationPullReveal.offered(
        asksCode = lockStore.asksProtectedCode.value,
        offersKernel = deps.gate.isOffered.value || state.value.scope.shelter.kernelIds.isNotEmpty(),
    )

    private fun titleOf(conversationId: String): String? =
        conversations().firstOrNull { it.id == conversationId }?.displayTitle(state.value.currentUserId)

    companion object {
        const val CODE_PAUSE_MILLIS: Long = 250
        private val ARCHIVES_ONLY = setOf(ConversationFilter.ARCHIVED)
    }
}
