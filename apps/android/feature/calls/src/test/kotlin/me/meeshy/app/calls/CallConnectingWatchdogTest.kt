package me.meeshy.app.calls

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import org.junit.Test

/** #24466 — la fenêtre de liaison d'un appel REPRIS est celle d'iOS `connectingFailBudget` : la grâce du serveur plus un battement. */
@OptIn(ExperimentalCoroutinesApi::class)
class CallConnectingWatchdogTest {

    private fun TestScope.fires(isResuming: Boolean): () -> Boolean {
        var fired = false
        backgroundScope.launch { RealCallConnectingWatchdog().countdown(isResuming).collect { fired = true } }
        return { fired }
    }

    @Test
    fun `an ordinary call fails its connect phase at 45 s`() = runTest {
        val fired = fires(isResuming = false)

        advanceTimeBy(44_999)
        runCurrent()
        assertThat(fired()).isFalse()

        advanceTimeBy(1)
        runCurrent()
        assertThat(fired()).isTrue()
    }

    @Test
    fun `a resumed call holds its connect phase 70 s - never less than the server grace plus a beat`() = runTest {
        val fired = fires(isResuming = true)

        advanceTimeBy(69_999)
        runCurrent()
        assertThat(fired()).isFalse()

        advanceTimeBy(1)
        runCurrent()
        assertThat(fired()).isTrue()
    }

    @Test
    fun `the unqualified countdown is the ordinary one`() = runTest {
        var fired = false
        backgroundScope.launch { RealCallConnectingWatchdog().countdown().collect { fired = true } }

        advanceTimeBy(45_000)
        runCurrent()

        assertThat(fired).isTrue()
    }
}
