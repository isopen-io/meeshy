package me.meeshy.sdk.model.lock

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.runBlocking
import org.junit.Test

/**
 * Behavioural coverage of the PIN-entry state machine that drives the conversation
 * lock sheet. iOS embeds this exact logic INSIDE the SwiftUI view
 * (`ConversationLockSheet.handleComplete`), where it is untestable; the TDD-coverage
 * rubric's directive is to push such decisions into a pure reducer and cover it —
 * which is what this suite exercises. Every `when`/`if` arm below has a test,
 * including the inert (buffer-full / empty-delete) and failure (wrong-PIN / mismatch)
 * arms.
 */
class LockPinReducerTest {

    /** Records every commit/remove the reducer emits so a test can assert on them. */
    private class RecordingOracle(
        private val masterPin: String? = null,
        private val locks: Map<String, String> = emptyMap(),
    ) : LockPinOracle {
        override suspend fun attemptMasterPin(pin: String): PinAttemptOutcome = judged(masterPin != null && masterPin == pin)
        override suspend fun attemptLock(conversationId: String, pin: String): PinAttemptOutcome = judged(locks[conversationId] == pin)
        private fun judged(right: Boolean) = if (right) PinAttemptOutcome.Granted else PinAttemptOutcome.Rejected()
    }

    /** Ce que fait la feuille : le chiffre s'affiche, puis le code complet se juge. */
    private fun LockPinReducer.onDigit(state: LockPinState, digit: Int): LockPinResult {
        val typed = typed(state, digit)
        return if (typed == state) LockPinResult(state, emptyList()) else runBlocking { settle(typed) }
    }

    private fun reducer(
        masterPin: String? = null,
        locks: Map<String, String> = emptyMap(),
    ) = LockPinReducer(RecordingOracle(masterPin, locks))

    private fun LockPinReducer.type(state: LockPinState, digits: String): LockPinResult {
        var result = LockPinResult(state, emptyList())
        for (ch in digits) {
            result = onDigit(result.state, ch - '0')
        }
        return result
    }

    // MARK: - pinLength / currentPin derivation

    @Test
    fun setup_master_pin_length_is_six_at_every_step() {
        val enter = LockPinState(LockPinMode.SETUP_MASTER_PIN, conversationId = null)
        assertThat(enter.pinLength).isEqualTo(6)
        assertThat(enter.copy(step = 2).pinLength).isEqualTo(6)
    }

    @Test
    fun lock_conversation_length_is_six_to_verify_master_then_four_for_the_code() {
        val verify = LockPinState(LockPinMode.LOCK_CONVERSATION, conversationId = "c1", step = 0)
        val code = verify.copy(step = 1)
        val confirm = verify.copy(step = 2)
        assertThat(verify.pinLength).isEqualTo(6)
        assertThat(code.pinLength).isEqualTo(4)
        assertThat(confirm.pinLength).isEqualTo(4)
    }

    @Test
    fun unlock_conversation_length_is_four() {
        assertThat(LockPinState(LockPinMode.UNLOCK_CONVERSATION, "c1").pinLength).isEqualTo(4)
    }

    @Test
    fun current_pin_reads_the_confirm_buffer_only_during_the_confirm_step() {
        val s = LockPinState(LockPinMode.SETUP_MASTER_PIN, null, step = 2, pin = "111111", confirmPin = "22")
        assertThat(s.currentPin).isEqualTo("22")
        assertThat(s.copy(step = 0).currentPin).isEqualTo("111111")
        assertThat(s.filledCount).isEqualTo(2)
    }

    @Test
    fun copy_key_maps_every_mode_and_step() {
        assertThat(LockPinState(LockPinMode.SETUP_MASTER_PIN, null, step = 0).copy).isEqualTo(LockPinCopy.CREATE_MASTER_PIN)
        assertThat(LockPinState(LockPinMode.SETUP_MASTER_PIN, null, step = 2).copy).isEqualTo(LockPinCopy.CONFIRM_MASTER_PIN)
        assertThat(LockPinState(LockPinMode.LOCK_CONVERSATION, "c", step = 0).copy).isEqualTo(LockPinCopy.VERIFY_MASTER_PIN)
        assertThat(LockPinState(LockPinMode.LOCK_CONVERSATION, "c", step = 1).copy).isEqualTo(LockPinCopy.ENTER_CODE)
        assertThat(LockPinState(LockPinMode.LOCK_CONVERSATION, "c", step = 2).copy).isEqualTo(LockPinCopy.CONFIRM_CODE)
        assertThat(LockPinState(LockPinMode.UNLOCK_CONVERSATION, "c").copy).isEqualTo(LockPinCopy.UNLOCK)
    }

    // MARK: - Digit append guards

    @Test
    fun a_digit_appends_and_clears_any_prior_error() {
        val start = LockPinState(LockPinMode.UNLOCK_CONVERSATION, "c1", error = LockPinError.CODE_INCORRECT)
        val result = reducer(locks = mapOf("c1" to "9999")).onDigit(start, 1)
        assertThat(result.state.pin).isEqualTo("1")
        assertThat(result.state.error).isNull()
        assertThat(result.effects).isEmpty()
    }

    @Test
    fun a_digit_is_inert_once_the_buffer_is_already_full() {
        // 4-digit unlock buffer already full but not yet completing (guarded before handleComplete).
        val full = LockPinState(LockPinMode.UNLOCK_CONVERSATION, "c1", pin = "1234")
        val result = reducer(locks = mapOf("c1" to "0000")).onDigit(full, 5)
        assertThat(result.state).isEqualTo(full)
        assertThat(result.effects).isEmpty()
    }

    @Test
    fun out_of_range_digits_are_ignored() {
        val start = LockPinState(LockPinMode.UNLOCK_CONVERSATION, "c1")
        assertThat(reducer().onDigit(start, 10).state).isEqualTo(start)
        assertThat(reducer().onDigit(start, -1).state).isEqualTo(start)
    }

    // MARK: - Delete

    @Test
    fun delete_drops_the_last_digit_of_the_active_buffer() {
        val s = LockPinState(LockPinMode.LOCK_CONVERSATION, "c1", step = 2, pin = "1234", confirmPin = "12")
        assertThat(reducer().onDelete(s).confirmPin).isEqualTo("1")
        assertThat(reducer().onDelete(s.copy(step = 1)).pin).isEqualTo("123")
    }

    @Test
    fun delete_on_an_empty_buffer_is_inert() {
        val s = LockPinState(LockPinMode.UNLOCK_CONVERSATION, "c1", pin = "")
        assertThat(reducer().onDelete(s)).isEqualTo(s)
    }

    // MARK: - Setup master PIN flow

    @Test
    fun entering_the_master_pin_advances_to_the_confirm_step_keeping_the_pin() {
        val result = reducer().type(LockPinState(LockPinMode.SETUP_MASTER_PIN, null), "123456")
        assertThat(result.state.step).isEqualTo(2)
        assertThat(result.state.pin).isEqualTo("123456")
        assertThat(result.effects).isEmpty()
    }

    @Test
    fun a_matching_confirm_commits_the_master_pin_and_completes() {
        val r = reducer()
        val afterFirst = r.type(LockPinState(LockPinMode.SETUP_MASTER_PIN, null), "123456")
        val done = r.type(afterFirst.state, "123456")
        assertThat(done.effects).containsExactly(
            LockPinEffect.CommitMasterPin("123456"),
            LockPinEffect.Completed,
        ).inOrder()
    }

    @Test
    fun a_mismatched_confirm_resets_to_the_first_entry_with_a_mismatch_error() {
        val r = reducer()
        val afterFirst = r.type(LockPinState(LockPinMode.SETUP_MASTER_PIN, null), "123456")
        val mismatch = r.type(afterFirst.state, "000000")
        assertThat(mismatch.state.step).isEqualTo(0)
        assertThat(mismatch.state.pin).isEmpty()
        assertThat(mismatch.state.confirmPin).isEmpty()
        assertThat(mismatch.state.error).isEqualTo(LockPinError.PIN_MISMATCH)
        assertThat(mismatch.effects).isEmpty()
    }

    // MARK: - Lock conversation flow

    @Test
    fun locking_verifies_the_master_pin_then_takes_a_four_digit_code_confirmed_twice() {
        val r = reducer(masterPin = "123456")
        val verified = r.type(LockPinState(LockPinMode.LOCK_CONVERSATION, "c1"), "123456")
        assertThat(verified.state.step).isEqualTo(1)
        assertThat(verified.state.pin).isEmpty()

        val entered = r.type(verified.state, "4321")
        assertThat(entered.state.step).isEqualTo(2)
        assertThat(entered.state.pin).isEqualTo("4321")

        val done = r.type(entered.state, "4321")
        assertThat(done.effects).containsExactly(
            LockPinEffect.CommitLock("c1", "4321"),
            LockPinEffect.Completed,
        ).inOrder()
    }

    @Test
    fun a_wrong_master_pin_keeps_the_verify_step_and_flags_it() {
        val r = reducer(masterPin = "123456")
        val wrong = r.type(LockPinState(LockPinMode.LOCK_CONVERSATION, "c1"), "999999")
        assertThat(wrong.state.step).isEqualTo(0)
        assertThat(wrong.state.pin).isEmpty()
        assertThat(wrong.state.error).isEqualTo(LockPinError.MASTER_PIN_INCORRECT)
        assertThat(wrong.effects).isEmpty()
    }

    @Test
    fun a_mismatched_lock_code_resets_to_the_code_entry_step() {
        val r = reducer(masterPin = "123456")
        val verified = r.type(LockPinState(LockPinMode.LOCK_CONVERSATION, "c1"), "123456")
        val entered = r.type(verified.state, "4321")
        val mismatch = r.type(entered.state, "1111")
        assertThat(mismatch.state.step).isEqualTo(1)
        assertThat(mismatch.state.pin).isEmpty()
        assertThat(mismatch.state.confirmPin).isEmpty()
        assertThat(mismatch.state.error).isEqualTo(LockPinError.CODE_MISMATCH)
        assertThat(mismatch.effects).isEmpty()
    }

    @Test
    fun a_lock_with_no_conversation_id_cannot_commit() {
        val r = reducer(masterPin = "123456")
        val verified = r.type(LockPinState(LockPinMode.LOCK_CONVERSATION, conversationId = null), "123456")
        val entered = r.type(verified.state, "4321")
        val done = r.type(entered.state, "4321")
        assertThat(done.effects).isEmpty()
    }

    // MARK: - Unlock conversation flow

    @Test
    fun the_correct_code_removes_the_lock_and_completes() {
        val done = reducer(locks = mapOf("c1" to "4321"))
            .type(LockPinState(LockPinMode.UNLOCK_CONVERSATION, "c1"), "4321")
        assertThat(done.effects).containsExactly(
            LockPinEffect.RemoveLock("c1"),
            LockPinEffect.Completed,
        ).inOrder()
    }

    @Test
    fun a_wrong_unlock_code_flags_it_and_keeps_the_sheet_open() {
        val wrong = reducer(locks = mapOf("c1" to "4321"))
            .type(LockPinState(LockPinMode.UNLOCK_CONVERSATION, "c1"), "0000")
        assertThat(wrong.state.pin).isEmpty()
        assertThat(wrong.state.error).isEqualTo(LockPinError.CODE_INCORRECT)
        assertThat(wrong.effects).isEmpty()
    }

    @Test
    fun an_unlock_with_no_conversation_id_cannot_remove() {
        val done = reducer(locks = mapOf("c1" to "4321"))
            .type(LockPinState(LockPinMode.UNLOCK_CONVERSATION, conversationId = null), "4321")
        assertThat(done.effects).isEmpty()
    }

    // MARK: - Open (locked-tap gate) flow

    @Test
    fun open_conversation_length_is_four() {
        assertThat(LockPinState(LockPinMode.OPEN_CONVERSATION, "c1").pinLength).isEqualTo(4)
    }

    @Test
    fun open_conversation_copy_is_open() {
        assertThat(LockPinState(LockPinMode.OPEN_CONVERSATION, "c1").copy).isEqualTo(LockPinCopy.OPEN)
    }

    @Test
    fun the_correct_code_opens_the_conversation_and_leaves_the_lock_in_place() {
        val done = reducer(locks = mapOf("c1" to "4321"))
            .type(LockPinState(LockPinMode.OPEN_CONVERSATION, "c1"), "4321")
        // Unlike UNLOCK, opening must NOT remove the lock — it stays locked for next time.
        assertThat(done.effects).containsExactly(
            LockPinEffect.OpenConversation("c1"),
            LockPinEffect.Completed,
        ).inOrder()
        assertThat(done.effects).doesNotContain(LockPinEffect.RemoveLock("c1"))
    }

    @Test
    fun a_wrong_open_code_flags_it_and_keeps_the_sheet_open() {
        val wrong = reducer(locks = mapOf("c1" to "4321"))
            .type(LockPinState(LockPinMode.OPEN_CONVERSATION, "c1"), "0000")
        assertThat(wrong.state.pin).isEmpty()
        assertThat(wrong.state.error).isEqualTo(LockPinError.CODE_INCORRECT)
        assertThat(wrong.effects).isEmpty()
    }

    @Test
    fun an_open_with_no_conversation_id_cannot_open() {
        val done = reducer(locks = mapOf("c1" to "4321"))
            .type(LockPinState(LockPinMode.OPEN_CONVERSATION, conversationId = null), "4321")
        assertThat(done.effects).isEmpty()
    }

    // MARK: - Ranger dans le Kernel : le code du chat d'abord (#26897)

    @Test
    fun the_kernel_asks_the_four_digits_of_the_chat_under_its_own_words() {
        val asked = LockPinState(LockPinMode.MOVE_TO_KERNEL, "c1")
        assertThat(asked.pinLength).isEqualTo(4)
        assertThat(asked.copy).isEqualTo(LockPinCopy.MOVE_TO_KERNEL)
    }

    @Test
    fun the_correct_code_moves_the_chat_and_leaves_its_lock_in_place() {
        val done = reducer(locks = mapOf("c1" to "4321")).type(LockPinState(LockPinMode.MOVE_TO_KERNEL, "c1"), "4321")
        assertThat(done.effects).containsExactly(LockPinEffect.MoveToKernel("c1"), LockPinEffect.Completed).inOrder()
    }

    @Test
    fun a_wrong_code_moves_nothing_and_keeps_the_sheet_open() {
        val wrong = reducer(locks = mapOf("c1" to "4321")).type(LockPinState(LockPinMode.MOVE_TO_KERNEL, "c1"), "0000")
        assertThat(wrong.state.pin).isEmpty()
        assertThat(wrong.state.error).isEqualTo(LockPinError.CODE_INCORRECT)
        assertThat(wrong.effects).isEmpty()
    }

    // MARK: - Unlock-all (Settings master-PIN → drop every lock) flow

    @Test
    fun unlock_all_length_is_six_and_takes_no_conversation() {
        val s = LockPinState(LockPinMode.UNLOCK_ALL, conversationId = null)
        assertThat(s.pinLength).isEqualTo(6)
    }

    @Test
    fun unlock_all_copy_is_unlock_all() {
        assertThat(LockPinState(LockPinMode.UNLOCK_ALL, null).copy).isEqualTo(LockPinCopy.UNLOCK_ALL)
    }

    @Test
    fun the_correct_master_pin_removes_every_lock_and_completes() {
        val done = reducer(masterPin = "123456")
            .type(LockPinState(LockPinMode.UNLOCK_ALL, null), "123456")
        assertThat(done.effects).containsExactly(
            LockPinEffect.RemoveAllLocks,
            LockPinEffect.Completed,
        ).inOrder()
    }

    @Test
    fun a_wrong_unlock_all_master_pin_flags_it_and_removes_nothing() {
        val wrong = reducer(masterPin = "123456")
            .type(LockPinState(LockPinMode.UNLOCK_ALL, null), "000000")
        assertThat(wrong.state.pin).isEmpty()
        assertThat(wrong.state.confirmPin).isEmpty()
        assertThat(wrong.state.error).isEqualTo(LockPinError.MASTER_PIN_INCORRECT)
        assertThat(wrong.effects).isEmpty()
    }

    // MARK: - « Codes et protections » (#26785)

    @Test
    fun the_master_pin_opens_the_protections_without_touching_the_vault() {
        val gate = LockPinState(LockPinMode.OPEN_PROTECTIONS, conversationId = null)
        assertThat(gate.pinLength).isEqualTo(MASTER_PIN_LENGTH)
        assertThat(gate.copy).isEqualTo(LockPinCopy.OPEN_PROTECTIONS)

        assertThat(reducer(masterPin = "123456").type(gate, "123456").effects).containsExactly(LockPinEffect.Completed)
    }

    @Test
    fun a_wrong_master_pin_opens_no_protection() {
        val wrong = reducer(masterPin = "123456").type(LockPinState(LockPinMode.OPEN_PROTECTIONS, null), "000000")

        assertThat(wrong.effects).isEmpty()
        assertThat(wrong.state.pin).isEmpty()
        assertThat(wrong.state.error).isEqualTo(LockPinError.MASTER_PIN_INCORRECT)
    }

    @Test
    fun once_the_protections_are_open_a_new_master_pin_is_chosen_without_the_old_one() {
        val chosen = reducer(masterPin = "123456")
            .type(LockPinState(LockPinMode.CHANGE_MASTER_PIN, null, step = 1), "654321654321")

        assertThat(chosen.effects).containsExactly(LockPinEffect.CommitMasterPin("654321"), LockPinEffect.Completed).inOrder()
    }

    // MARK: - Change master PIN (Settings: verify current → enter new → confirm new) flow

    @Test
    fun change_master_pin_length_is_six_at_every_step() {
        val s = LockPinState(LockPinMode.CHANGE_MASTER_PIN, conversationId = null)
        assertThat(s.pinLength).isEqualTo(6)
        assertThat(s.copy(step = 1).pinLength).isEqualTo(6)
        assertThat(s.copy(step = 2).pinLength).isEqualTo(6)
    }

    @Test
    fun change_master_pin_copy_maps_each_step() {
        assertThat(LockPinState(LockPinMode.CHANGE_MASTER_PIN, null, step = 0).copy)
            .isEqualTo(LockPinCopy.CHANGE_VERIFY_MASTER_PIN)
        assertThat(LockPinState(LockPinMode.CHANGE_MASTER_PIN, null, step = 1).copy)
            .isEqualTo(LockPinCopy.NEW_MASTER_PIN)
        assertThat(LockPinState(LockPinMode.CHANGE_MASTER_PIN, null, step = 2).copy)
            .isEqualTo(LockPinCopy.CONFIRM_NEW_MASTER_PIN)
    }

    @Test
    fun changing_verifies_the_current_pin_then_takes_a_new_one_confirmed_twice() {
        val r = reducer(masterPin = "123456")
        val verified = r.type(LockPinState(LockPinMode.CHANGE_MASTER_PIN, null), "123456")
        assertThat(verified.state.step).isEqualTo(1)
        assertThat(verified.state.pin).isEmpty()
        assertThat(verified.effects).isEmpty()

        val entered = r.type(verified.state, "654321")
        assertThat(entered.state.step).isEqualTo(2)
        assertThat(entered.state.pin).isEqualTo("654321")

        val done = r.type(entered.state, "654321")
        assertThat(done.effects).containsExactly(
            LockPinEffect.CommitMasterPin("654321"),
            LockPinEffect.Completed,
        ).inOrder()
    }

    @Test
    fun a_wrong_current_master_pin_keeps_the_verify_step_and_flags_it() {
        val wrong = reducer(masterPin = "123456")
            .type(LockPinState(LockPinMode.CHANGE_MASTER_PIN, null), "999999")
        assertThat(wrong.state.step).isEqualTo(0)
        assertThat(wrong.state.pin).isEmpty()
        assertThat(wrong.state.error).isEqualTo(LockPinError.MASTER_PIN_INCORRECT)
        assertThat(wrong.effects).isEmpty()
    }

    @Test
    fun a_mismatched_new_master_pin_resets_to_the_new_entry_step_not_the_verify_step() {
        val r = reducer(masterPin = "123456")
        val verified = r.type(LockPinState(LockPinMode.CHANGE_MASTER_PIN, null), "123456")
        val entered = r.type(verified.state, "654321")
        val mismatch = r.type(entered.state, "111111")
        // Rewinds to step 1 (choose new) — NOT step 0 (verify current, already passed).
        assertThat(mismatch.state.step).isEqualTo(1)
        assertThat(mismatch.state.pin).isEmpty()
        assertThat(mismatch.state.confirmPin).isEmpty()
        assertThat(mismatch.state.error).isEqualTo(LockPinError.PIN_MISMATCH)
        assertThat(mismatch.effects).isEmpty()
    }

    // MARK: - Remove master PIN (Settings: verify master → clear) flow

    @Test
    fun remove_master_pin_length_is_six() {
        assertThat(LockPinState(LockPinMode.REMOVE_MASTER_PIN, null).pinLength).isEqualTo(6)
    }

    @Test
    fun remove_master_pin_copy_is_remove_master() {
        assertThat(LockPinState(LockPinMode.REMOVE_MASTER_PIN, null).copy)
            .isEqualTo(LockPinCopy.REMOVE_MASTER_PIN)
    }

    @Test
    fun the_correct_master_pin_removes_the_master_pin_and_completes() {
        val done = reducer(masterPin = "123456")
            .type(LockPinState(LockPinMode.REMOVE_MASTER_PIN, null), "123456")
        assertThat(done.effects).containsExactly(
            LockPinEffect.RemoveMasterPin,
            LockPinEffect.Completed,
        ).inOrder()
    }

    @Test
    fun a_wrong_remove_master_pin_flags_it_and_removes_nothing() {
        val wrong = reducer(masterPin = "123456")
            .type(LockPinState(LockPinMode.REMOVE_MASTER_PIN, null), "000000")
        assertThat(wrong.state.pin).isEmpty()
        assertThat(wrong.state.error).isEqualTo(LockPinError.MASTER_PIN_INCORRECT)
        assertThat(wrong.effects).isEmpty()
    }

    // MARK: - Waiting

    /** Un magasin qui répond toujours la même chose. */
    private fun answering(outcome: PinAttemptOutcome) = LockPinReducer(
        object : LockPinOracle {
            override suspend fun attemptMasterPin(pin: String) = outcome
            override suspend fun attemptLock(conversationId: String, pin: String) = outcome
        },
    )

    @Test
    fun after_too_many_failures_every_sheet_says_how_long_to_wait_instead_of_incorrect() {
        val refusals = listOf(PinAttemptOutcome.Rejected(30_000), PinAttemptOutcome.Throttled(29_001))
        val sheets = LockPinMode.entries.filter { it != LockPinMode.SETUP_MASTER_PIN }.map { LockPinState(it, "c1") }

        refusals.forEach { refusal ->
            sheets.forEach { sheet ->
                val refused = answering(refusal).type(sheet, "1".repeat(sheet.pinLength))

                assertThat(refused.state.retryInSeconds).isEqualTo(30)
                assertThat(refused.state.error).isNull()
                assertThat(refused.state.currentPin).isEmpty()
                assertThat(refused.effects).isEmpty()
            }
        }
    }

    @Test
    fun the_wait_is_no_longer_said_once_a_new_code_is_typed() {
        val waiting = LockPinState(LockPinMode.OPEN_CONVERSATION, "c1", retryInSeconds = 30)

        assertThat(reducer().onDigit(waiting, 1).state.retryInSeconds).isNull()
    }

    @Test
    fun a_code_the_vault_refused_to_keep_is_said_and_chosen_again() {
        fun refused(mode: LockPinMode) = LockPinState(mode, "c1", step = 2, pin = "1", confirmPin = "1").notSaved()

        assertThat(refused(LockPinMode.SETUP_MASTER_PIN)).isEqualTo(
            LockPinState(LockPinMode.SETUP_MASTER_PIN, "c1", step = 0, error = LockPinError.CODE_NOT_SAVED),
        )
        assertThat(refused(LockPinMode.LOCK_CONVERSATION).step).isEqualTo(1)
        assertThat(refused(LockPinMode.CHANGE_MASTER_PIN).step).isEqualTo(1)
    }
}
