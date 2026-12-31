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
import me.meeshy.sdk.chat.ChatRouterBus
import me.meeshy.sdk.lock.ConversationLockStore
import me.meeshy.sdk.lock.ConversationUnlockSessionStore
import me.meeshy.sdk.lock.KernelConversations
import me.meeshy.sdk.lock.KernelDoor
import me.meeshy.sdk.lock.KernelOpening
import me.meeshy.sdk.lock.oracle
import me.meeshy.sdk.model.lock.LockPinEffect
import me.meeshy.sdk.model.lock.LockPinKeypad
import me.meeshy.sdk.model.lock.LockPinMode
import me.meeshy.sdk.model.lock.LockPinResult
import me.meeshy.sdk.model.lock.LockPinState

/**
 * Porte du fil : une conversation verrouillee par code demande son code quel que soit le chemin
 * d'ouverture (notification, lien profond, recherche, widget, liste). Un code accepte vaut pour la
 * session ([ConversationUnlockSessionStore], memoire, efface a la deconnexion).
 */
@HiltViewModel
class ChatLockGateViewModel @Inject constructor(
    private val lockStore: ConversationLockStore,
    private val unlockSession: ConversationUnlockSessionStore,
    private val chats: ChatRouterBus,
    private val kernel: KernelConversations,
    private val door: KernelDoor,
) : ViewModel() {

    private val _prompt = MutableStateFlow<LockPinState?>(null)
    val prompt: StateFlow<LockPinState?> = _prompt.asStateFlow()

    private val keypad = LockPinKeypad(
        oracle = lockStore.oracle(),
        scope = viewModelScope,
        show = { _prompt.value = it },
        stillShown = { _prompt.value == it },
        settled = ::settle,
    )

    private var shownId: String? = null

    /** Lecture synchrone : pas d'image du fil avant la decision. */
    fun isAdmitted(conversationId: String): Boolean =
        unlockSession.admits(conversationId, lockStore.isLocked(conversationId))

    fun admitted(conversationId: String): Flow<Boolean> =
        combine(lockStore.lockedConversationIdsFlow, unlockSession.session) { _, session ->
            session.admits(conversationId, lockStore.isLocked(conversationId))
        }.onStart { shownId = conversationId }

    fun isProtected(conversationId: String): Boolean = lockStore.isLocked(conversationId)

    fun protection(conversationId: String): Flow<Boolean> =
        lockStore.lockedConversationIdsFlow.map { lockStore.isLocked(conversationId) }.distinctUntilChanged()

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

    /**
     * Code abandonné : ce qui avait été demandé à cette conversation (un message où atterrir, la recherche, une réponse)
     * part avec lui, pour que rien ne s'applique à sa prochaine ouverture (iOS `Router.abandonLockedOpening`).
     */
    fun abandon(conversationId: String) {
        chats.consume(conversationId)
    }

    fun onDigit(conversationId: String, digit: Int) = keypad.onDigit(promptFor(conversationId), digit)

    fun onDelete(conversationId: String) = keypad.onDelete(promptFor(conversationId))

    private fun settle(result: LockPinResult) {
        _prompt.value = result.state.takeUnless { LockPinEffect.Completed in result.effects }
        result.effects.forEach { effect ->
            if (effect is LockPinEffect.OpenConversation) unlockSession.unlock(effect.conversationId)
        }
    }
}
