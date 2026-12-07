package me.meeshy.sdk.battery

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.model.battery.BatteryEvent
import me.meeshy.sdk.model.battery.BatteryPhase
import me.meeshy.sdk.model.battery.BatteryRoster
import me.meeshy.sdk.model.battery.BatteryRosterSnapshot
import me.meeshy.sdk.model.battery.BatteryState
import org.junit.Test

/**
 * Le niveau répondu à « Tu as la charge ? » ([BatteryStore.adopt]) reste sur l'avatar : une reconnexion qui rattrape les
 * épisodes ne l'efface pas ; il cède à un état plus frais, ou s'efface 30 minutes après sa mesure (horloge injectée).
 */
class BatteryRepositoryAnsweredTest {

    private object NoCache : BatteryRosterCache {
        override fun read(): BatteryRosterSnapshot? = null

        override fun write(snapshot: BatteryRosterSnapshot?) = Unit
    }

    private class Harness(scope: TestScope) {
        val events = MutableSharedFlow<BatteryEvent>(extraBufferCapacity = 8)
        val connected = MutableStateFlow(false)
        var snapshot: List<BatteryState> = emptyList()
        val repository = BatteryRepository(
            BatterySources(
                events = events,
                connected = connected,
                snapshot = { snapshot },
                fetch = { BatteryFetch.Unavailable },
                viewerId = { "me" },
                cache = NoCache,
                now = { scope.testScheduler.currentTime },
            ),
            StandardTestDispatcher(scope.testScheduler),
        )
    }

    private fun state(userId: String = "u2", level: Int = 64, at: Long = 0L) =
        BatteryState(userId, BatteryPhase.LOW, level, charging = false, lowPower = false, estimatedMinutes = null, measuredAtMillis = at, deviceLabel = null)

    @Test
    fun `une reconnexion qui rattrape les episodes n'efface pas le niveau repondu`() = runTest {
        val h = Harness(this)
        testScheduler.runCurrent()
        h.repository.adopt(state(level = 64, at = testScheduler.currentTime))

        h.snapshot = listOf(state(userId = "u3", level = 12, at = testScheduler.currentTime))
        h.connected.value = true
        testScheduler.runCurrent()
        h.connected.value = false
        testScheduler.runCurrent()
        h.connected.value = true
        testScheduler.runCurrent()

        assertThat(h.repository.roster.value.stateOf("u2")?.level).isEqualTo(64)
        assertThat(h.repository.roster.value.stateOf("u3")?.level).isEqualTo(12)
    }

    @Test
    fun `le niveau repondu s'efface trente minutes apres sa mesure`() = runTest {
        val h = Harness(this)
        testScheduler.runCurrent()
        h.repository.adopt(state(level = 64, at = testScheduler.currentTime))

        testScheduler.advanceTimeBy(BatteryRoster.ANSWERED_LIFETIME_MILLIS - 1)
        testScheduler.runCurrent()
        assertThat(h.repository.roster.value.stateOf("u2")?.level).isEqualTo(64)

        testScheduler.advanceTimeBy(1)
        testScheduler.runCurrent()
        assertThat(h.repository.roster.value.stateOf("u2")).isNull()
    }

    @Test
    fun `un etat plus frais recu par le fil remplace le niveau repondu`() = runTest {
        val h = Harness(this)
        testScheduler.runCurrent()
        h.repository.adopt(state(level = 64, at = testScheduler.currentTime))
        testScheduler.advanceTimeBy(1_000L)

        h.events.emit(BatteryEvent.Changed(state(level = 15, at = testScheduler.currentTime), null))
        testScheduler.runCurrent()

        assertThat(h.repository.roster.value.stateOf("u2")?.level).isEqualTo(15)
        assertThat(h.repository.roster.value.answered).isEmpty()
    }

    @Test
    fun `la deconnexion du compte emporte le niveau repondu`() = runTest {
        val h = Harness(this)
        testScheduler.runCurrent()
        h.repository.adopt(state(level = 64, at = testScheduler.currentTime))
        h.repository.clear()
        testScheduler.runCurrent()
        assertThat(h.repository.roster.value.stateOf("u2")).isNull()
    }
}
