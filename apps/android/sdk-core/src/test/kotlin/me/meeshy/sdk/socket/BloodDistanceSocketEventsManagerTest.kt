package me.meeshy.sdk.socket

import app.cash.turbine.test
import com.google.common.truth.Truth.assertThat
import io.mockk.every
import io.mockk.mockk
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestCoroutineScheduler
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.Json
import me.meeshy.sdk.model.blooddistance.BloodDistance
import me.meeshy.sdk.model.blooddistance.BloodDistanceBucket
import me.meeshy.sdk.model.blooddistance.BloodDistanceEvent
import me.meeshy.sdk.model.socket.SocketEventNames
import org.json.JSONObject
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/** Les événements descendants de la distance d'un Sang (#18752) atteignent leur flux typé, à travers le vrai décodeur. */
@RunWith(RobolectricTestRunner::class)
class BloodDistanceSocketEventsManagerTest {
    private val json = Json { ignoreUnknownKeys = true; isLenient = true; explicitNulls = false; coerceInputValues = true }
    private val scheduler = TestCoroutineScheduler()
    private val awa = "64b7f0c2a1b2c3d4e5f60718"

    private fun state(bucket: String) =
        """{"userId":"$awa","distance":{"meters":3200,"bucket":"$bucket"},"measuredAt":"2026-11-30T08:10:00.000Z","expiresAt":"2026-11-30T09:10:00.000Z"}"""

    private fun wired(): Pair<BloodDistanceSocketEventsManager, Map<String, (Array<Any>) -> Unit>> {
        val handlers = mutableMapOf<String, (Array<Any>) -> Unit>()
        val socket: SocketManager = mockk(relaxed = true)
        every { socket.on(any(), any()) } answers { handlers[firstArg()] = secondArg() }
        val router = SocketEventRouter(SocketEventRegistrar { event, callback -> socket.on(event, callback) }, StandardTestDispatcher(scheduler))
        return BloodDistanceSocketEventsManager(router, json).also { it.attach() } to handlers
    }

    private fun Map<String, (Array<Any>) -> Unit>.deliver(event: String, payload: String) {
        getValue(event).invoke(arrayOf(JSONObject(payload)))
        scheduler.advanceUntilIdle()
    }

    @Test
    fun `les deux evenements descendants sont ecoutes`() {
        val (_, handlers) = wired()
        assertThat(handlers.keys).containsAtLeast(SocketEventNames.BLOOD_DISTANCE_UPDATED, SocketEventNames.BLOOD_DISTANCE_CLEARED)
    }

    @Test
    fun `updated porte la distance, un palier inconnu retire l'etat, cleared retire`() = runTest {
        val (manager, handlers) = wired()
        manager.events.test {
            handlers.deliver(SocketEventNames.BLOOD_DISTANCE_UPDATED, """{"userId":"$awa","state":${state("km")}}""")
            assertThat((awaitItem() as BloodDistanceEvent.Updated).state.distance).isEqualTo(BloodDistance(3200, BloodDistanceBucket.KM))
            handlers.deliver(SocketEventNames.BLOOD_DISTANCE_UPDATED, """{"userId":"$awa","state":${state("furlongs")}}""")
            assertThat(awaitItem()).isEqualTo(BloodDistanceEvent.Cleared(awa))
            handlers.deliver(SocketEventNames.BLOOD_DISTANCE_CLEARED, """{"userId":"$awa"}""")
            assertThat(awaitItem()).isEqualTo(BloodDistanceEvent.Cleared(awa))
            cancelAndIgnoreRemainingEvents()
        }
    }
}
