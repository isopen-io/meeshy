package me.meeshy.app.kernel

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.isEnabled
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import com.google.common.truth.Truth.assertThat
import com.google.common.truth.Truth.assertWithMessage
import me.meeshy.core.kernel.screen.KernelCodeKind
import me.meeshy.core.kernel.vault.KernelLockInfo
import me.meeshy.core.kernel.vault.KernelProblem
import me.meeshy.core.kernel.vault.KernelUnlockOutcome
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** Une ouverture déjà en cours se dit avec son attente, puis le pavé revient (#26664) ; un serveur muet se dit aussi (#26665). */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "en-w411dp-h891dp")
class KernelUnlockWaitTest {

    @get:Rule val compose = createComposeRule()

    private var clock = 0L
    private val tries = mutableListOf<String>()

    private fun gate(outcome: KernelUnlockOutcome, codeKind: KernelCodeKind? = null) {
        compose.mainClock.autoAdvance = false
        compose.setContent {
            CompositionLocalProvider(LocalReduceMotion provides true) {
                MeeshyTheme {
                    KernelUnlockGate(
                        info = KernelLockInfo(0, 3, nextConsequenceIsDestroy = false, nextPauseMs = 0, nextFailureDestroys = false), statusReads = 1, isWorking = false,
                        createdWhileLeaving = false, creationUnconfirmed = false,
                        onUnlock = { outcome.also { _ -> tries += it.code } }, onCancel = {}, codeKind = codeKind, now = { clock },
                    )
                }
            }
        }
        compose.mainClock.advanceTimeBy(100)
    }

    private fun key(digit: Char) = compose.onNode(hasContentDescription(digit.toString()) and hasClickAction())

    private fun type() {
        CODE.forEach { key(it).performScrollTo().performClick() }
        compose.mainClock.advanceTimeBy(1_500)
    }

    /** L'heure avance de [ms], et l'écran la relit. */
    private fun later(ms: Long) {
        clock += ms
        compose.mainClock.advanceTimeBy(1_100)
    }

    private fun shows(text: String) = compose.onAllNodesWithText(text).fetchSemanticsNodes().isNotEmpty()

    @Test
    fun `an opening already underway says how long is left, and the pad comes back at that time`() {
        gate(KernelUnlockOutcome.Waiting(untilEpochMs = 90_000, interrupted = false))
        type()

        assertThat(tries).containsExactly(CODE)
        assertThat(shows("A previous opening hasn't finished. Try again in 2 minutes.")).isTrue()
        key('5').assertIsNotEnabled()

        later(31_000)
        assertThat(shows("A previous opening hasn't finished. Try again in 1 minute.")).isTrue()
        key('5').assertIsNotEnabled()

        later(59_000)
        assertThat(compose.onAllNodesWithText("A previous opening", substring = true).fetchSemanticsNodes()).isEmpty()
        key('5').assertIsEnabled()
        type()
        assertThat(tries).containsExactly(CODE, CODE)
    }

    @Test
    fun `interrupted openings say so, in hours past the first one`() {
        gate(KernelUnlockOutcome.Waiting(untilEpochMs = 2 * 3_600_000L + 1, interrupted = true))
        type()

        assertThat(shows("Several openings were interrupted. Try again in 3 hours.")).isTrue()
    }

    @Test
    fun `without a time to come, the pad stays usable under the usual words`() {
        gate(KernelUnlockOutcome.Failed(KernelProblem.OPENING_IN_PROGRESS))
        type()

        assertThat(shows("Another opening is already in progress. Try again a little later.")).isTrue()
        key('5').assertIsEnabled()
    }

    @Test
    fun `a silent server says so, and never that the code is wrong`() {
        gate(KernelUnlockOutcome.Failed(KernelProblem.NOT_RESPONDING))
        type()

        assertThat(shows("The server isn't responding. Try again in a moment.")).isTrue()
        assertWithMessage("un code juste n'est pas un code faux").that(shows("Incorrect code.")).isFalse()
        key('5').assertIsEnabled()
    }

    /** Le champ d'un code à lettres et la bascule attendent comme les touches. */
    @Test
    fun `a closed pad takes neither letters nor a change of keyboard`() {
        compose.mainClock.autoAdvance = false
        compose.setContent {
            CompositionLocalProvider(LocalReduceMotion provides true) {
                MeeshyTheme { KernelPinPad(title = "Code", onSubmit = { _, _ -> }, kind = KernelCodeKind.ALPHANUMERIC, warning = "Wait", closed = true) }
            }
        }
        compose.mainClock.advanceTimeBy(100)

        compose.onNode(hasSetTextAction() and isEnabled()).assertDoesNotExist()
        compose.onNodeWithText("Digit code").assertIsNotEnabled()
        assertThat(shows("Wait")).isTrue()
    }

    private companion object {
        const val CODE = "246813"
    }
}
