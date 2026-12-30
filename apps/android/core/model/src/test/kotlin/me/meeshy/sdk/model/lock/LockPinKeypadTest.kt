package me.meeshy.sdk.model.lock

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.runTest
import org.junit.Test

/** Un code se vérifie lentement (#15076) : la frappe se voit tout de suite, et un verdict ne vaut que pour la feuille qui l'attend. */
@OptIn(ExperimentalCoroutinesApi::class)
class LockPinKeypadTest {

    private class Slow : LockPinOracle {
        val verdict = CompletableDeferred<PinAttemptOutcome>()
        var asked = 0
        override suspend fun attemptMasterPin(pin: String): PinAttemptOutcome = PinAttemptOutcome.Rejected()
        override suspend fun attemptLock(conversationId: String, pin: String): PinAttemptOutcome {
            asked++
            return verdict.await()
        }
    }

    private class Sheet(scope: TestScope, oracle: LockPinOracle) {
        var shown: LockPinState? = LockPinState(LockPinMode.OPEN_CONVERSATION, "c1")
        val settled = mutableListOf<LockPinResult>()
        private val keypad = LockPinKeypad(oracle, scope, show = { shown = it }, stillShown = { it == shown }) { settled += it }
        fun type(digits: String) = digits.forEach { digit -> shown?.let { keypad.onDigit(it, digit - '0') } }
        fun delete() = shown?.let(keypad::onDelete)
    }

    @Test
    fun `the last digit shows while the code is checked, and nothing else is taken`() = runTest {
        val oracle = Slow()
        val sheet = Sheet(this, oracle)

        sheet.type("12345")
        sheet.delete()

        assertThat(sheet.shown?.filledCount).isEqualTo(4)
        assertThat(oracle.asked).isEqualTo(1)
        assertThat(sheet.settled).isEmpty()

        oracle.verdict.complete(PinAttemptOutcome.Granted)
        advanceUntilIdle()

        assertThat(sheet.settled.single().effects).contains(LockPinEffect.OpenConversation("c1"))
    }

    @Test
    fun `a sheet closed while its code is checked opens nothing`() = runTest {
        val oracle = Slow()
        val sheet = Sheet(this, oracle)
        sheet.type("1234")

        sheet.shown = null
        oracle.verdict.complete(PinAttemptOutcome.Granted)
        advanceUntilIdle()

        assertThat(sheet.settled).isEmpty()
    }

    @Test
    fun `an incomplete code asks nobody and can be corrected`() = runTest {
        val oracle = Slow()
        val sheet = Sheet(this, oracle)

        sheet.type("123")
        sheet.delete()

        assertThat(sheet.shown?.pin).isEqualTo("12")
        assertThat(oracle.asked).isEqualTo(0)
    }
}
