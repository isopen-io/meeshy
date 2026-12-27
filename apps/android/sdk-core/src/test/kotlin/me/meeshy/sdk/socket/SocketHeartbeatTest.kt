package me.meeshy.sdk.socket

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import org.junit.Test

@OptIn(ExperimentalCoroutinesApi::class)
class SocketHeartbeatTest {

    @Test
    fun `sans lecteur de la mesure aucun battement ne part`() = runTest {
        val sent = mutableListOf<Long>()
        val heartbeat = SocketHeartbeat(backgroundScope, flowOf(false), nowEpochMs = { testScheduler.currentTime })

        heartbeat.start { sent += it }
        advanceTimeBy(600_000)

        assertThat(sent).isEmpty()
    }

    @Test
    fun `un lecteur recoit une mesure aussitot, puis toutes les 30 s, et son depart l'arrete`() = runTest {
        val sent = mutableListOf<Long>()
        val observed = MutableStateFlow(false)
        val heartbeat = SocketHeartbeat(backgroundScope, observed, nowEpochMs = { testScheduler.currentTime })
        heartbeat.start { sent += it }
        advanceTimeBy(5_000)

        observed.value = true
        advanceTimeBy(60_001)
        assertThat(sent).containsExactly(5_000L, 35_000L, 65_000L).inOrder()

        observed.value = false
        advanceTimeBy(120_000)
        assertThat(sent).hasSize(3)
    }

    @Test
    fun `stop arrete la cadence et un nouveau start ne double pas la boucle`() = runTest {
        val sent = mutableListOf<Long>()
        val heartbeat = SocketHeartbeat(backgroundScope, flowOf(true), nowEpochMs = { testScheduler.currentTime })

        heartbeat.start { sent += it }
        heartbeat.start { sent += it }
        runCurrent()
        assertThat(sent).hasSize(1)
        heartbeat.stop()
        advanceTimeBy(120_000)
        assertThat(sent).hasSize(1)
    }

    @Test
    fun `une emission qui echoue ne tue pas la boucle`() = runTest {
        var calls = 0
        val heartbeat = SocketHeartbeat(backgroundScope, flowOf(true))

        heartbeat.start { calls++; if (calls == 1) error("socket fermee") }
        advanceTimeBy(30_001)

        assertThat(calls).isEqualTo(2)
    }
}
