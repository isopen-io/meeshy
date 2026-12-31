package me.meeshy.sdk.model.lock

/**
 * Pure state machine for the conversation lock PIN sheet.
 *
 * Parity with iOS `ConversationLockSheet` — but where iOS embeds this logic inside
 * the SwiftUI view's `handleComplete` (untestable), Android extracts it into this
 * reducer so every transition is covered by JVM unit tests (see
 * `TDD-COVERAGE.md`'s "push testable decisions out of the Composable" directive).
 * The Composable becomes a dumb renderer of [LockPinState] that forwards digit /
 * delete intents and applies the emitted [LockPinEffect]s.
 *
 * SOTA over iOS: iOS's `shakeAndReset` blindly rewinds `step = 1` on any failure,
 * which lands the master-PIN setup flow (which has no step 1) on a mislabelled
 * screen. Here a confirm mismatch rewinds to the mode's real *entry* step
 * (0 for setup, 1 for a conversation code), and a wrong verify PIN keeps its own
 * step — so the header copy always matches the buffer the user is editing.
 */

/** Master PIN length (6 digits) — parity iOS `ConversationLockManager`. */
public const val MASTER_PIN_LENGTH: Int = 6

/** Per-conversation code length (4 digits) — parity iOS. */
public const val CONVERSATION_PIN_LENGTH: Int = 4

/**
 * The lock flows the sheet can drive. The first three are reachable from the
 * conversation context menu; [OPEN_CONVERSATION] is the tap gate — entering a
 * locked conversation's code to view it *without* removing the lock (parity iOS
 * `ConversationLockSheet.Mode.openConversation`).
 */
public enum class LockPinMode {
    SETUP_MASTER_PIN,
    LOCK_CONVERSATION,
    UNLOCK_CONVERSATION,
    OPEN_CONVERSATION,

    /**
     * « Kernel », au bord de tête d'un chat protégé : son code se demande avant de l'y ranger (#26897, iOS
     * `ConversationLockSheet.Mode.moveToKernel`). Rangé, il ne se demande plus.
     */
    MOVE_TO_KERNEL,

    /**
     * Settings-level "change the master PIN": verify the current 6-digit master PIN
     * (step 0), enter a new one (step 1), confirm it (step 2), then commit the new PIN
     * (parity iOS `ConversationLockSheet.Mode.changeMasterPin`). Every per-conversation
     * lock keeps its own code — only the gate that authorises locking changes.
     */
    CHANGE_MASTER_PIN,

    /**
     * Settings-level "remove the master PIN": verify the master PIN once, then clear it
     * (parity iOS `ConversationLockSheet.Mode.removeMasterPin`). SOTA over iOS, which
     * force-removes even while conversation locks still exist (orphaning them — a lock
     * can no longer be authorised or unlocked-all): the entry affordance is offered only
     * while nothing is locked (see [ConversationListViewModel.onRemoveMasterPin]) and the
     * committed [LockPinEffect.RemoveMasterPin] is applied through the store's *guarded*
     * `removeMasterPin`, a no-op while any lock survives.
     */
    REMOVE_MASTER_PIN,

    /**
     * Settings-level "unlock everything": verify the master PIN once, then drop
     * every per-conversation lock in one go (parity iOS `ConversationLockSheet.Mode.unlockAll`).
     * The master PIN itself stays set — only the conversation locks are removed.
     */
    UNLOCK_ALL,

    /**
     * « Codes et protections » : le code PIN principal, demandé une fois, ouvre les réglages des codes (#26785, iOS
     * `ConversationLockSheet.Mode.openProtections`). Rien ne change dans le coffre.
     */
    OPEN_PROTECTIONS,
}

/** Which localized header copy the sheet shows for the current `(mode, step)`. */
public enum class LockPinCopy {
    CREATE_MASTER_PIN,
    CONFIRM_MASTER_PIN,
    VERIFY_MASTER_PIN,
    ENTER_CODE,
    CONFIRM_CODE,
    UNLOCK,
    OPEN,
    MOVE_TO_KERNEL,
    UNLOCK_ALL,

    /** Change flow step 0 — verify the *current* master PIN before choosing a new one. */
    CHANGE_VERIFY_MASTER_PIN,

    /** Change flow step 1 — choose the new master PIN. */
    NEW_MASTER_PIN,

    /** Change flow step 2 — confirm the new master PIN. */
    CONFIRM_NEW_MASTER_PIN,

    /** Remove flow — verify the master PIN to confirm its removal. */
    REMOVE_MASTER_PIN,

    /** « Codes et protections » : le code PIN principal avant d'y entrer. */
    OPEN_PROTECTIONS,
}

/** The failure surfaced under the PIN dots after an incorrect entry. */
public enum class LockPinError {
    MASTER_PIN_INCORRECT,
    PIN_MISMATCH,
    CODE_MISMATCH,
    CODE_INCORRECT,

    /** Le coffre n'a pas gardé le code : rien n'a changé (iOS `conversation.lock.error.codeNotSaved`). */
    CODE_NOT_SAVED,

    /** Le code est juste, mais un autre compte de l'appareil range ce chat dans son Kernel (iOS `conversation.lock.error.keptByAnotherAccount`). */
    KEPT_BY_ANOTHER_ACCOUNT,
}

/**
 * Immutable snapshot of the PIN sheet. `step` mirrors iOS: `0` = first entry,
 * `1` = the 4-digit code entry (lock flow only), `2` = the confirm buffer.
 */
public data class LockPinState(
    val mode: LockPinMode,
    val conversationId: String?,
    val step: Int = 0,
    val pin: String = "",
    val confirmPin: String = "",
    val error: LockPinError? = null,
    /** Trop d'échecs : combien de secondes attendre. Dit à la place de [error], jusqu'au prochain chiffre. */
    val retryInSeconds: Long? = null,
) {
    /** How many digits the current step expects. */
    public val pinLength: Int
        get() = when (mode) {
            LockPinMode.SETUP_MASTER_PIN -> MASTER_PIN_LENGTH
            LockPinMode.LOCK_CONVERSATION -> if (step == 0) MASTER_PIN_LENGTH else CONVERSATION_PIN_LENGTH
            LockPinMode.UNLOCK_CONVERSATION, LockPinMode.OPEN_CONVERSATION, LockPinMode.MOVE_TO_KERNEL,
            -> CONVERSATION_PIN_LENGTH
            LockPinMode.CHANGE_MASTER_PIN, LockPinMode.REMOVE_MASTER_PIN, LockPinMode.UNLOCK_ALL,
            LockPinMode.OPEN_PROTECTIONS,
            -> MASTER_PIN_LENGTH
        }

    /** The buffer being edited: the confirm buffer during step 2, else the primary buffer. */
    public val currentPin: String get() = if (step == 2) confirmPin else pin

    /** Tous les chiffres y sont : le code se juge. */
    public val isComplete: Boolean get() = currentPin.length >= pinLength

    /** Number of filled dots. */
    public val filledCount: Int get() = currentPin.length

    /** The header copy for the current `(mode, step)`. */
    public val copy: LockPinCopy
        get() = when (mode) {
            LockPinMode.SETUP_MASTER_PIN ->
                if (step == 2) LockPinCopy.CONFIRM_MASTER_PIN else LockPinCopy.CREATE_MASTER_PIN
            LockPinMode.LOCK_CONVERSATION -> when (step) {
                0 -> LockPinCopy.VERIFY_MASTER_PIN
                1 -> LockPinCopy.ENTER_CODE
                else -> LockPinCopy.CONFIRM_CODE
            }
            LockPinMode.UNLOCK_CONVERSATION -> LockPinCopy.UNLOCK
            LockPinMode.OPEN_CONVERSATION -> LockPinCopy.OPEN
            LockPinMode.MOVE_TO_KERNEL -> LockPinCopy.MOVE_TO_KERNEL
            LockPinMode.CHANGE_MASTER_PIN -> when (step) {
                0 -> LockPinCopy.CHANGE_VERIFY_MASTER_PIN
                1 -> LockPinCopy.NEW_MASTER_PIN
                else -> LockPinCopy.CONFIRM_NEW_MASTER_PIN
            }
            LockPinMode.REMOVE_MASTER_PIN -> LockPinCopy.REMOVE_MASTER_PIN
            LockPinMode.UNLOCK_ALL -> LockPinCopy.UNLOCK_ALL
            LockPinMode.OPEN_PROTECTIONS -> LockPinCopy.OPEN_PROTECTIONS
        }
}

/** Le coffre refuse le code choisi : il se choisit de nouveau, et la feuille dit pourquoi. */
public fun LockPinState.notSaved(): LockPinState = copy(
    step = if (mode == LockPinMode.SETUP_MASTER_PIN) 0 else 1,
    pin = "",
    confirmPin = "",
    error = LockPinError.CODE_NOT_SAVED,
)

/** Le code était le bon, et rien n'a bougé : la feuille reste ouverte et dit pourquoi. */
public fun LockPinState.keptByAnotherAccount(): LockPinState =
    copy(pin = "", confirmPin = "", error = LockPinError.KEPT_BY_ANOTHER_ACCOUNT)

/** Les essais que juge le magasin des verrous, lentement et en les comptant ([PinAttemptOutcome]). */
public interface LockPinOracle {
    public suspend fun attemptMasterPin(pin: String): PinAttemptOutcome
    public suspend fun attemptLock(conversationId: String, pin: String): PinAttemptOutcome
}

/** A durable side effect the caller applies to the lock store after a step completes. */
public sealed interface LockPinEffect {
    public data class CommitMasterPin(val pin: String) : LockPinEffect
    public data class CommitLock(val conversationId: String, val pin: String) : LockPinEffect
    public data class RemoveLock(val conversationId: String) : LockPinEffect

    /**
     * Clear the master PIN (the remove flow). Applied through the store's *guarded*
     * `removeMasterPin`, which is a no-op while any conversation lock survives — so a
     * lock can never be orphaned behind a PIN the user can no longer produce.
     */
    public object RemoveMasterPin : LockPinEffect

    /**
     * Drop every per-conversation lock at once (the unlock-all flow). The master
     * PIN is deliberately left in place — parity iOS `unlockAll`, which calls
     * `removeAllLocks()` only.
     */
    public object RemoveAllLocks : LockPinEffect

    /**
     * The tap gate accepted the code — navigate into [conversationId]. The lock is
     * deliberately left in place (contrast [RemoveLock]): opening a locked
     * conversation reveals it once, it stays locked for the next visit.
     */
    public data class OpenConversation(val conversationId: String) : LockPinEffect

    /** Le code du chat est le bon : il se range dans le Kernel (#26897). Son verrou reste. */
    public data class MoveToKernel(val conversationId: String) : LockPinEffect

    /** The flow finished successfully — dismiss the sheet (or chain the next one). */
    public object Completed : LockPinEffect
}

/** The next [LockPinState] plus any [LockPinEffect]s produced by a digit. */
public data class LockPinResult(val state: LockPinState, val effects: List<LockPinEffect>)

/** Drives [LockPinState] transitions; pure apart from the injected [oracle]. */
public class LockPinReducer(private val oracle: LockPinOracle) {

    /** Appends [digit] to the active buffer ; inert once the buffer is full. */
    public fun typed(state: LockPinState, digit: Int): LockPinState {
        if (digit !in 0..9 || state.isComplete) return state
        val appended = state.currentPin + digit.toString()
        val advanced = if (state.step == 2) state.copy(confirmPin = appended) else state.copy(pin = appended)
        return advanced.copy(error = null, retryInSeconds = null)
    }

    /** Completes the step once the buffer is full. Suspends while the [oracle] judges the code. */
    public suspend fun settle(state: LockPinState): LockPinResult =
        if (state.isComplete) complete(state) else LockPinResult(state, emptyList())

    /** Removes the last digit of the active buffer; inert when it is empty. */
    public fun onDelete(state: LockPinState): LockPinState = when {
        state.step == 2 -> if (state.confirmPin.isEmpty()) state else state.copy(confirmPin = state.confirmPin.dropLast(1))
        state.pin.isEmpty() -> state
        else -> state.copy(pin = state.pin.dropLast(1))
    }

    private suspend fun complete(state: LockPinState): LockPinResult = when (state.mode) {
        LockPinMode.SETUP_MASTER_PIN -> completeSetup(state)
        LockPinMode.LOCK_CONVERSATION -> completeLock(state)
        LockPinMode.UNLOCK_CONVERSATION -> completeUnlock(state)
        LockPinMode.OPEN_CONVERSATION -> completeOpen(state)
        LockPinMode.MOVE_TO_KERNEL -> completeMoveToKernel(state)
        LockPinMode.CHANGE_MASTER_PIN -> completeChange(state)
        LockPinMode.REMOVE_MASTER_PIN -> completeRemove(state)
        LockPinMode.UNLOCK_ALL -> completeUnlockAll(state)
        LockPinMode.OPEN_PROTECTIONS -> completeOpenProtections(state)
    }

    private fun completeSetup(state: LockPinState): LockPinResult = when (state.step) {
        0 -> LockPinResult(state.copy(step = 2, error = null), emptyList())
        else ->
            if (state.pin == state.confirmPin) {
                LockPinResult(state, listOf(LockPinEffect.CommitMasterPin(state.pin), LockPinEffect.Completed))
            } else {
                mismatch(state, LockPinError.PIN_MISMATCH, entryStep = 0)
            }
    }

    private suspend fun completeLock(state: LockPinState): LockPinResult = when (state.step) {
        0 ->
            behindMasterPin(state) {
                LockPinResult(state.copy(step = 1, pin = "", confirmPin = "", error = null), emptyList())
            }
        1 -> LockPinResult(state.copy(step = 2, error = null), emptyList())
        else ->
            if (state.pin != state.confirmPin) {
                mismatch(state, LockPinError.CODE_MISMATCH, entryStep = 1)
            } else if (state.conversationId == null) {
                LockPinResult(state, emptyList())
            } else {
                LockPinResult(
                    state,
                    listOf(LockPinEffect.CommitLock(state.conversationId, state.pin), LockPinEffect.Completed),
                )
            }
    }

    private suspend fun completeUnlock(state: LockPinState): LockPinResult =
        behindLock(state) { LockPinResult(state, listOf(LockPinEffect.RemoveLock(it), LockPinEffect.Completed)) }

    private suspend fun completeOpen(state: LockPinState): LockPinResult =
        behindLock(state) { LockPinResult(state, listOf(LockPinEffect.OpenConversation(it), LockPinEffect.Completed)) }

    private suspend fun completeMoveToKernel(state: LockPinState): LockPinResult =
        behindLock(state) { LockPinResult(state, listOf(LockPinEffect.MoveToKernel(it), LockPinEffect.Completed)) }

    private suspend fun completeChange(state: LockPinState): LockPinResult = when (state.step) {
        0 ->
            behindMasterPin(state) {
                LockPinResult(state.copy(step = 1, pin = "", confirmPin = "", error = null), emptyList())
            }
        1 -> LockPinResult(state.copy(step = 2, error = null), emptyList())
        else ->
            if (state.pin == state.confirmPin) {
                LockPinResult(state, listOf(LockPinEffect.CommitMasterPin(state.pin), LockPinEffect.Completed))
            } else {
                mismatch(state, LockPinError.PIN_MISMATCH, entryStep = 1)
            }
    }

    private suspend fun completeRemove(state: LockPinState): LockPinResult =
        behindMasterPin(state) { LockPinResult(state, listOf(LockPinEffect.RemoveMasterPin, LockPinEffect.Completed)) }

    private suspend fun completeUnlockAll(state: LockPinState): LockPinResult =
        behindMasterPin(state) { LockPinResult(state, listOf(LockPinEffect.RemoveAllLocks, LockPinEffect.Completed)) }

    private suspend fun completeOpenProtections(state: LockPinState): LockPinResult =
        behindMasterPin(state) { LockPinResult(state, listOf(LockPinEffect.Completed)) }

    private fun mismatch(state: LockPinState, error: LockPinError, entryStep: Int): LockPinResult =
        LockPinResult(state.copy(step = entryStep, pin = "", confirmPin = "", error = error), emptyList())

    private suspend fun behindMasterPin(state: LockPinState, granted: () -> LockPinResult): LockPinResult {
        val outcome = oracle.attemptMasterPin(state.pin)
        return if (outcome == PinAttemptOutcome.Granted) granted() else refusal(state, LockPinError.MASTER_PIN_INCORRECT, outcome)
    }

    private suspend fun behindLock(state: LockPinState, granted: (String) -> LockPinResult): LockPinResult {
        val conversationId = state.conversationId ?: return LockPinResult(state, emptyList())
        val outcome = oracle.attemptLock(conversationId, state.pin)
        return if (outcome == PinAttemptOutcome.Granted) granted(conversationId) else refusal(state, LockPinError.CODE_INCORRECT, outcome)
    }

    /** Un refus muet pousserait à réessayer, et chaque essai rallonge l'attente : elle se dit, à la place de « incorrect ». */
    private fun refusal(state: LockPinState, incorrect: LockPinError, outcome: PinAttemptOutcome): LockPinResult {
        val wait = outcome.retryInMillis.takeIf { it > 0 }?.let { (it + 999) / 1_000 }
        val refused = state.copy(pin = "", confirmPin = "", error = incorrect.takeIf { wait == null }, retryInSeconds = wait)
        return LockPinResult(refused, emptyList())
    }
}
