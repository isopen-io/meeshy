package me.meeshy.app.conversations

import me.meeshy.sdk.model.lock.LockPinState
import me.meeshy.sdk.model.lock.LockPinMode
import me.meeshy.sdk.model.lock.LockPinEffect
import me.meeshy.sdk.model.lock.LockPinResult
import me.meeshy.sdk.model.lock.LockPinKeypad
import me.meeshy.sdk.model.lock.keptByAnotherAccount
import me.meeshy.sdk.model.lock.notSaved
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update
import me.meeshy.sdk.lock.ConversationLockStore
import me.meeshy.sdk.lock.ConversationUnlockSessionStore
import me.meeshy.sdk.lock.deriving
import me.meeshy.sdk.lock.oracle

/**
 * Verrou par code de la liste : ouverture des feuilles PIN, enchainement
 * SETUP_MASTER_PIN -> saisie du code, application des effets de chaque etape ([LockPinKeypad]).
 * Instancie par le ViewModel ; l'ouverture d'une conversation lui est deleguee
 * par [openConversation].
 */
internal class ConversationListLockCoordinator(
    scope: CoroutineScope,
    private val state: MutableStateFlow<ConversationListUiState>,
    private val lockStore: ConversationLockStore,
    private val unlockSession: ConversationUnlockSessionStore = ConversationUnlockSessionStore(),
    /** Les détails d'une conversation, ouverts par le toucher de son avatar (#15989). */
    private val openInfo: (String) -> Unit = {},
    /** Le chat vient d'être verrouillé : il quitte la liste (#26785). */
    private val onLocked: (String) -> Unit = {},
    /** Le code du chat vient d'être accepté pour le ranger dans le Kernel (#26897). */
    private val onKernelCodeAccepted: (String) -> Unit = {},
    /** Les codes de cet appareil sont perdus pour de bon : la liste le dit, une fois. */
    private val onLocksLost: () -> Unit = {},
    private val openConversation: (String) -> Unit,
) {

    private val keypad = LockPinKeypad(
        oracle = lockStore.oracle(),
        scope = scope,
        show = { typed -> state.update { it.copy(lockPrompt = typed) } },
        stillShown = { state.value.lockPrompt == it },
        settled = ::applyLockResult,
    )

    /**
     * Pose uniquement pendant une feuille SETUP_MASTER_PIN ouverte pour un verrou
     * demande : le code maitre valide, le flux enchaine sur la saisie du code.
     */
    private var pendingLockConversationId: String? = null

    /**
     * La conversation dont l'AVATAR a été touché sous verrou (#15989) : le code accepté ouvre ses détails,
     * jamais son fil. Un code abandonné, ou toute autre feuille, l'oublie.
     */
    private var pendingInfoAfterUnlock: String? = null

    fun isLocked(id: String): Boolean = lockStore.isLocked(id)

    /**
     * Miroir vivant des ids verrouilles ; rejoue l'instantane a l'abonnement. La liste ouverte devant l'utilisateur
     * prend acte d'un coffre perdu (#19088) : les pushs ne restent pas scelles pour toujours sur des verrous disparus, et
     * [onLocksLost] le dit, sans quoi des chats proteges reparaitraient sans un mot.
     */
    suspend fun observe() {
        if (lockStore.acknowledgeLostLocks()) onLocksLost()
        lockStore.lockedConversationIdsFlow.collect { ids ->
            state.update { it.copy(lockedConversationIds = ids, hasMasterPin = lockStore.hasMasterPin()) }
        }
    }

    /** Tap sur une rangee : ouvre, ou demande le code si la rangee est verrouillee. */
    fun onConversationTap(id: String) {
        pendingInfoAfterUnlock = null
        if (lockStore.isLocked(id)) {
            state.update { it.copy(lockPrompt = LockPinState(LockPinMode.OPEN_CONVERSATION, id)) }
        } else {
            openConversation(id)
        }
    }

    /** Toucher d'avatar : les détails, derrière le code quand la conversation est verrouillée. */
    fun onAvatarInfo(id: String) {
        if (!lockStore.isLocked(id)) return openInfo(id)
        pendingInfoAfterUnlock = id
        state.update { it.copy(lockPrompt = LockPinState(LockPinMode.OPEN_CONVERSATION, id)) }
    }

    /** « Kernel » : le code du chat, avant de l'y ranger. */
    fun askKernelCode(id: String) {
        if (!lockStore.isLocked(id) || state.value.lockPrompt != null) return
        pendingLockConversationId = null
        pendingInfoAfterUnlock = null
        state.update { it.copy(lockPrompt = LockPinState(LockPinMode.MOVE_TO_KERNEL, id)) }
    }

    /** Verrouiller / deverrouiller [id], avec configuration du code maitre si absent. */
    fun onLockToggle(id: String) {
        pendingInfoAfterUnlock = null
        val prompt = when {
            lockStore.isLocked(id) -> LockPinState(LockPinMode.UNLOCK_CONVERSATION, id)
            lockStore.hasMasterPin() -> LockPinState(LockPinMode.LOCK_CONVERSATION, id)
            else -> {
                pendingLockConversationId = id
                LockPinState(LockPinMode.SETUP_MASTER_PIN, id)
            }
        }
        if (prompt.mode != LockPinMode.SETUP_MASTER_PIN) pendingLockConversationId = null
        state.update { it.copy(lockPrompt = prompt) }
    }

    /** Ouvre la feuille de deverrouillage global ; inerte quand elle ne leverait aucun code. */
    fun onUnlockAll() {
        if (lockStore.shelter.liftableIds.isEmpty()) return
        openMasterSheet(LockPinMode.UNLOCK_ALL)
    }

    /** Ouvre la feuille de changement du code maitre ; inerte sans code maitre. */
    fun onChangeMasterPin() {
        if (!lockStore.hasMasterPin()) return
        openMasterSheet(LockPinMode.CHANGE_MASTER_PIN)
    }

    /** Retrait du code maitre : refuse tant qu'un verrou existe. */
    fun onRemoveMasterPin() {
        if (!lockStore.hasMasterPin() || lockStore.lockedConversationIds.isNotEmpty()) return
        openMasterSheet(LockPinMode.REMOVE_MASTER_PIN)
    }

    private fun openMasterSheet(mode: LockPinMode) {
        pendingLockConversationId = null
        pendingInfoAfterUnlock = null
        state.update { it.copy(lockPrompt = LockPinState(mode, conversationId = null)) }
    }

    fun onLockDigit(digit: Int) {
        state.value.lockPrompt?.let { keypad.onDigit(it, digit) }
    }

    fun onLockDelete() {
        state.value.lockPrompt?.let(keypad::onDelete)
    }

    fun dismissLockPrompt() {
        pendingLockConversationId = null
        pendingInfoAfterUnlock = null
        state.update { it.copy(lockPrompt = null) }
    }

    private suspend fun applyLockResult(result: LockPinResult) {
        val shown = state.value.lockPrompt
        var nextPrompt: LockPinState? = result.state
        /** Garder un code prend du temps : une feuille refermée ou changée entre-temps ne revient pas. */
        fun show(prompt: LockPinState?) = state.update {
            it.copy(lockPrompt = if (it.lockPrompt == shown) prompt else it.lockPrompt, hasMasterPin = lockStore.hasMasterPin())
        }
        result.effects.forEach { effect ->
            when (effect) {
                is LockPinEffect.CommitMasterPin ->
                    if (!lockStore.deriving { setMasterPin(effect.pin) }) return show(result.state.notSaved())
                is LockPinEffect.CommitLock -> {
                    if (!lockStore.deriving { setLock(effect.conversationId, effect.pin) }) return show(result.state.notSaved())
                    unlockSession.revoke(effect.conversationId)
                    if (lockStore.isLocked(effect.conversationId)) onLocked(effect.conversationId)
                }
                is LockPinEffect.RemoveLock ->
                    if (!lockStore.removeLock(effect.conversationId)) return show(result.state.keptByAnotherAccount())
                LockPinEffect.RemoveMasterPin -> lockStore.removeMasterPin()
                LockPinEffect.RemoveAllLocks -> lockStore.removeLocksOutsideKernel()
                is LockPinEffect.OpenConversation -> {
                    unlockSession.unlock(effect.conversationId)
                    val wantsInfo = pendingInfoAfterUnlock == effect.conversationId
                    pendingInfoAfterUnlock = null
                    if (wantsInfo) openInfo(effect.conversationId) else openConversation(effect.conversationId)
                }
                is LockPinEffect.MoveToKernel -> onKernelCodeAccepted(effect.conversationId)
                LockPinEffect.Completed -> {
                    val pending = pendingLockConversationId
                    pendingLockConversationId = null
                    nextPrompt = if (result.state.mode == LockPinMode.SETUP_MASTER_PIN && pending != null) {
                        LockPinState(LockPinMode.LOCK_CONVERSATION, pending, step = 1)
                    } else {
                        null
                    }
                }
            }
        }
        // Un changement / retrait du code maitre ne touche pas l'ensemble verrouille :
        // le collecteur ne se declenche pas, on rafraichit la presence ici.
        show(nextPrompt)
    }
}
