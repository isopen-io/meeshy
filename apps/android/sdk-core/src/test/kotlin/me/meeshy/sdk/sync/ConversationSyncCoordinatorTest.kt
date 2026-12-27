package me.meeshy.sdk.sync

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.cache.CacheClock
import me.meeshy.sdk.model.socket.ForegroundCatchUps
import me.meeshy.sdk.model.socket.SocketLinkState
import org.junit.Test

@OptIn(ExperimentalCoroutinesApi::class)
class ConversationSyncCoordinatorTest {

    private class Clock(var now: Long = 100_000L) : CacheClock {
        override fun nowMillis() = now
    }

    private class Runner(var results: MutableList<Boolean> = mutableListOf()) : ConversationSyncRunner {
        var calls = 0
        var onRun: suspend () -> Unit = {}
        override suspend fun run(): Boolean {
            calls++
            onRun()
            return if (results.isEmpty()) true else results.removeAt(0)
        }
    }

    private class Harness(
        val runner: Runner = Runner(),
        val clock: Clock = Clock(),
        val foreground: MutableSharedFlow<Unit> = MutableSharedFlow(),
        val reconnect: MutableSharedFlow<Unit> = MutableSharedFlow(),
        val gaps: MutableSharedFlow<Unit> = MutableSharedFlow(),
        scope: kotlinx.coroutines.CoroutineScope,
    ) {
        val completions = ConversationSyncCompletions()
        val coordinator = ConversationSyncCoordinator(runner, clock, foreground, reconnect, gaps, scope, completions)
    }

    @Test
    fun `deux declenchements a moins de 3 s ne produisent qu une synchro`() = runTest {
        val h = Harness(scope = backgroundScope)
        h.coordinator.sync()
        h.clock.now += 2_999
        h.coordinator.sync()
        assertThat(h.runner.calls).isEqualTo(1)
        h.clock.now += 1
        h.coordinator.sync()
        assertThat(h.runner.calls).isEqualTo(2)
    }

    @Test
    fun `un echec n alimente pas l anti-rafale`() = runTest {
        val h = Harness(runner = Runner(mutableListOf(false)), scope = backgroundScope)
        assertThat(h.coordinator.sync()).isFalse()
        h.coordinator.sync()
        assertThat(h.runner.calls).isEqualTo(2)
    }

    @Test
    fun `un rattrapage de reconnexion n est pas absorbe par l anti-rafale`() = runTest {
        val h = Harness(scope = backgroundScope)
        h.coordinator.sync()
        h.clock.now += 100
        h.coordinator.reconnected()
        assertThat(h.runner.calls).isEqualTo(2)
    }

    @Test
    fun `un rattrapage demande pendant une synchro en vol est rejoue apres elle`() = runTest {
        val h = Harness(scope = backgroundScope)
        val gate = CompletableDeferred<Unit>()
        h.runner.onRun = { if (h.runner.calls == 1) gate.await() }
        val first = backgroundScope.launch(UnconfinedTestDispatcher(testScheduler)) { h.coordinator.sync() }
        assertThat(h.runner.calls).isEqualTo(1)
        h.coordinator.reconnected()
        assertThat(h.runner.calls).isEqualTo(1)
        gate.complete(Unit)
        first.join()
        assertThat(h.runner.calls).isEqualTo(2)
    }

    @Test
    fun `retour au premier plan, reconnexion et trou de sequence declenchent la synchro`() = runTest {
        val h = Harness(scope = backgroundScope)
        h.coordinator.attach()
        testScheduler.runCurrent()
        h.foreground.emit(Unit)
        testScheduler.runCurrent()
        assertThat(h.runner.calls).isEqualTo(1)
        h.clock.now += 5_000
        h.gaps.emit(Unit)
        testScheduler.runCurrent()
        assertThat(h.runner.calls).isEqualTo(2)
        h.clock.now += 100
        h.reconnect.emit(Unit)
        testScheduler.runCurrent()
        assertThat(h.runner.calls).isEqualTo(3)
        h.coordinator.detach()
    }

    @Test
    fun `chaque passe aboutie se dit une fois, un echec ne se dit pas`() = runTest {
        val h = Harness(runner = Runner(mutableListOf(false, true)), scope = backgroundScope)
        var passed = 0
        backgroundScope.launch { h.completions.passes.collect { passed++ } }
        testScheduler.runCurrent()

        h.coordinator.sync()
        testScheduler.runCurrent()
        assertThat(passed).isEqualTo(0)
        h.coordinator.sync()
        testScheduler.runCurrent()

        assertThat(h.runner.calls).isEqualTo(2)
        assertThat(passed).isEqualTo(1)
    }

    @Test
    fun `un retour au premier plan rattrape par la reconnexion ne fait qu'une passe`() = runTest {
        val entered = MutableSharedFlow<Unit>()
        val link = MutableStateFlow(SocketLinkState().opened().connected().state.suspended())
        val h = Harness(foreground = MutableSharedFlow(), scope = backgroundScope)
        val coordinator = ConversationSyncCoordinator(
            h.runner, h.clock, ForegroundCatchUps(entered, link).uncovered, h.reconnect, h.gaps, backgroundScope,
        )
        coordinator.attach()
        testScheduler.runCurrent()

        entered.emit(Unit)
        testScheduler.advanceTimeBy(500)
        link.value = link.value.opened().connected().state
        h.reconnect.emit(Unit)
        testScheduler.advanceTimeBy(60_000)

        assertThat(h.runner.calls).isEqualTo(1)
        coordinator.detach()
    }
}
