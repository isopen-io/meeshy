package me.meeshy.app.navigation

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import dagger.hilt.android.lifecycle.HiltViewModel
import javax.inject.Inject
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.onStart
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import me.meeshy.sdk.chat.ChatRouterBus
import me.meeshy.sdk.conversation.ConversationRepository
import me.meeshy.sdk.lock.ConversationLockStore
import me.meeshy.sdk.lock.ConversationUnlockSessionStore
import me.meeshy.sdk.lock.KernelConversations
import me.meeshy.sdk.lock.KernelDoor
import me.meeshy.sdk.lock.KernelOpening
import me.meeshy.sdk.model.lock.LockPinEffect
import me.meeshy.sdk.model.lock.LockPinMode
import me.meeshy.sdk.model.lock.LockPinOracle
import me.meeshy.sdk.model.lock.LockPinReducer
import me.meeshy.sdk.model.lock.LockPinState
import me.meeshy.sdk.session.SessionRepository
import me.meeshy.sdk.theme.displayTitle

/**
 * Porte du fil : une conversation verrouillee par code demande son code quel que soit le chemin
 * d'ouverture (notification, lien profond, recherche, widget, liste). Un code accepte vaut pour la
 * session ([ConversationUnlockSessionStore], memoire, efface a la deconnexion).
 */
@HiltViewModel
class ChatLockGateViewModel @Inject constructor(
    private val lockStore: ConversationLockStore,
    private val unlockSession: ConversationUnlockSessionStore,
    private val conversations: ConversationRepository,
    private val sessionRepository: SessionRepository,
    private val chats: ChatRouterBus,
    private val kernel: KernelConversations,
    private val door: KernelDoor,
) : ViewModel() {

    private val reducer = LockPinReducer(object : LockPinOracle {
        override fun verifyMasterPin(pin: String): Boolean = lockStore.verifyMasterPin(pin)
        override fun verifyLock(conversationId: String, pin: String): Boolean =
            lockStore.verifyLock(conversationId, pin)
    })

    private val _prompt = MutableStateFlow<LockPinState?>(null)
    val prompt: StateFlow<LockPinState?> = _prompt.asStateFlow()

    private val _conversationName = MutableStateFlow("")
    val conversationName: StateFlow<String> = _conversationName.asStateFlow()

    private var shownId: String? = null

    /** Lecture synchrone : pas d'image du fil avant la decision. */
    fun isAdmitted(conversationId: String): Boolean =
        unlockSession.admits(conversationId, lockStore.isLocked(conversationId))

    fun admitted(conversationId: String): Flow<Boolean> =
        combine(lockStore.lockedConversationIdsFlow, unlockSession.session) { _, session ->
            session.admits(conversationId, lockStore.isLocked(conversationId))
        }.onStart { shownId = conversationId }

    /** Le Kernel vaut pour UNE ouverture : le chat refermé, il se redemande. */
    override fun onCleared() {
        shownId?.let {
            kernel.closed(it)
            door.forget(KernelOpening.Chat(it))
        }
        super.onCleared()
    }

    fun isKeptInKernel(conversationId: String): Boolean =
        lockStore.shelterFor(listOf(conversationId)).isInKernel(conversationId)

    /** Rendu par le Kernel (sorti, effacé, plus servi), le chat redemande son propre code. */
    fun keptInKernel(conversationId: String): Flow<Boolean> =
        lockStore.shelterFlow.map { it.isInKernel(conversationId) }.distinctUntilChanged()

    fun askKernel(conversationId: String) = door.open(KernelOpening.Chat(conversationId))

    /** Rend la main quand le Kernel a servi cette demande, ou l'a oubliée en se refermant. */
    suspend fun awaitKernel(conversationId: String) {
        door.awaited.first { it != KernelOpening.Chat(conversationId) }
    }

    fun staysInKernel(conversationId: String): Boolean = isKeptInKernel(conversationId) && !isAdmitted(conversationId)

    fun promptFor(conversationId: String): LockPinState =
        _prompt.value ?: LockPinState(LockPinMode.OPEN_CONVERSATION, conversationId)

    fun loadName(conversationId: String) {
        viewModelScope.launch {
            _conversationName.value = conversations.cachedById(conversationId)
                ?.displayTitle(sessionRepository.currentUser.value?.id)
                .orEmpty()
        }
    }

    /**
     * Code abandonné : ce qui avait été demandé à cette conversation (un message où atterrir, la recherche, une réponse)
     * part avec lui, pour que rien ne s'applique à sa prochaine ouverture (iOS `Router.abandonLockedOpening`).
     */
    fun abandon(conversationId: String) {
        chats.consume(conversationId)
    }

    fun onDigit(conversationId: String, digit: Int) {
        val result = reducer.onDigit(promptFor(conversationId), digit)
        _prompt.value = result.state
        result.effects.forEach { effect ->
            if (effect is LockPinEffect.OpenConversation) unlockSession.unlock(effect.conversationId)
        }
    }

    fun onDelete(conversationId: String) {
        _prompt.update { reducer.onDelete(it ?: LockPinState(LockPinMode.OPEN_CONVERSATION, conversationId)) }
    }
}
