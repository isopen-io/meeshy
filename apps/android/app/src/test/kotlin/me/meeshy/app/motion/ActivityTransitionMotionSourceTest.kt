package me.meeshy.app.motion

import app.cash.turbine.test
import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.model.motion.ActivityRecognitionMapping
import me.meeshy.sdk.model.motion.ActivityTransitionSample
import me.meeshy.sdk.model.motion.MotionMode
import me.meeshy.sdk.model.motion.MotionReading
import org.junit.Test

/**
 * #21147 — la lecture RÉELLE du mode sur Android : l'API de transitions de Play Services, derrière un port que le test
 * pilote. Rien ne se demande sans Play Services ni sans l'autorisation ; une livraison devient des lectures, dans l'ordre.
 */
class ActivityTransitionMotionSourceTest {

    private class FakePort(
        override var servicesPresent: Boolean = true,
        var granted: Boolean = true,
        var accepts: Boolean = true,
    ) : ActivityTransitionPort {
        var requests = 0
        var removals = 0

        override fun permissionGranted(): Boolean = granted

        override fun request(onOutcome: (Boolean) -> Unit) {
            requests++
            onOutcome(accepts)
        }

        override fun remove() {
            removals++
        }
    }

    private val second = 1_000_000_000L

    private fun enter(activity: Int, nanos: Long) =
        ActivityTransitionSample(activity, ActivityRecognitionMapping.TRANSITION_ENTER, nanos)

    @Test
    fun `sans Play Services, la source se dit indisponible et ne demande rien`() {
        val port = FakePort(servicesPresent = false)
        val source = ActivityTransitionMotionSource(port)

        source.start()

        assertThat(source.available).isFalse()
        assertThat(port.requests).isEqualTo(0)
    }

    @Test
    fun `demarrer est idempotent, et ne demande rien tant que l'autorisation manque`() {
        val port = FakePort(granted = false)
        val source = ActivityTransitionMotionSource(port)

        source.start()
        assertThat(port.requests).isEqualTo(0)

        port.granted = true
        source.start()
        source.start()
        assertThat(port.requests).isEqualTo(1)
    }

    @Test
    fun `une demande refusee par Play Services se retente au demarrage suivant`() {
        val port = FakePort(accepts = false)
        val source = ActivityTransitionMotionSource(port)

        source.start()
        port.accepts = true
        source.start()

        assertThat(port.requests).isEqualTo(2)
    }

    @Test
    fun `une livraison devient des lectures dans l'ordre, et la derniere est le mode courant`() = runTest {
        val source = ActivityTransitionMotionSource(FakePort())
        val now = 1_800_000_000_000L

        source.readings.test {
            source.deliver(
                listOf(enter(ActivityRecognitionMapping.WALKING, 100 * second), enter(ActivityRecognitionMapping.IN_VEHICLE, 160 * second)),
                nowElapsedNanos = 160 * second,
                nowMillis = now,
            )
            assertThat(awaitItem()).isEqualTo(MotionReading(MotionMode.WALKING, now - 60_000L, confident = true))
            assertThat(awaitItem()).isEqualTo(MotionReading(MotionMode.AUTOMOTIVE, now, confident = true))
        }
        assertThat(source.current()).isEqualTo(MotionReading(MotionMode.AUTOMOTIVE, now, confident = true))
    }

    @Test
    fun `arreter retire la demande et oublie le mode courant`() {
        val port = FakePort()
        val source = ActivityTransitionMotionSource(port)
        source.start()
        source.deliver(listOf(enter(ActivityRecognitionMapping.STILL, 10 * second)), nowElapsedNanos = 10 * second, nowMillis = 5_000L)

        source.stop()
        source.start()

        assertThat(port.removals).isEqualTo(1)
        assertThat(port.requests).isEqualTo(2)
        assertThat(source.current()).isNull()
    }
}
