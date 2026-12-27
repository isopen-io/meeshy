package me.meeshy.sdk.model.socket

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import org.junit.Test

@OptIn(ExperimentalCoroutinesApi::class)
class ForegroundCatchUpsTest {

    private val neverConnected = SocketLinkState()
    private val connected = neverConnected.opened().connected().state
    private val suspended = connected.suspended()

    private class Harness(scope: TestScope, initial: SocketLinkState) {
        val entered = MutableSharedFlow<Unit>()
        val link = MutableStateFlow(initial)
        var passes = 0

        init {
            scope.backgroundScope.launch { ForegroundCatchUps(entered, link).uncovered.collect { passes++ } }
            scope.runCurrent()
        }
    }

    @Test
    fun `une socket restee ouverte ne rattrape rien, le retour relit aussitot`() = runTest {
        val h = Harness(this, connected)

        h.entered.emit(Unit)
        runCurrent()

        assertThat(h.passes).isEqualTo(1)
    }

    @Test
    fun `sans connexion anterieure aucune reconnexion ne viendra, le retour relit aussitot`() = runTest {
        val h = Harness(this, neverConnected.opened())

        h.entered.emit(Unit)
        runCurrent()

        assertThat(h.passes).isEqualTo(1)
    }

    @Test
    fun `une socket suspendue qui se reconnecte dans le delai rattrape seule`() = runTest {
        val h = Harness(this, suspended)

        h.entered.emit(Unit)
        advanceTimeBy(600)
        h.link.value = suspended.opened().connected().state
        advanceTimeBy(60_000)

        assertThat(h.passes).isEqualTo(0)
    }

    @Test
    fun `une reconnexion qui tarde laisse le retour relire une fois au bout de deux secondes`() = runTest {
        val h = Harness(this, suspended)

        h.entered.emit(Unit)
        advanceTimeBy(1_999)
        assertThat(h.passes).isEqualTo(0)
        advanceTimeBy(2)
        assertThat(h.passes).isEqualTo(1)

        h.link.value = suspended.opened().connected().state
        advanceTimeBy(60_000)
        assertThat(h.passes).isEqualTo(1)
    }

    @Test
    fun `deux retours rapproches n'arment qu'une relecture`() = runTest {
        val h = Harness(this, suspended)

        h.entered.emit(Unit)
        advanceTimeBy(1_000)
        h.entered.emit(Unit)
        advanceTimeBy(60_000)

        assertThat(h.passes).isEqualTo(1)
    }
}
