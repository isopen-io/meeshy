package me.meeshy.sdk.motion

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.model.motion.MotionMode
import me.meeshy.sdk.model.motion.MotionReading
import me.meeshy.sdk.model.motion.MotionReportAckWire
import me.meeshy.sdk.model.motion.MotionReportBody
import me.meeshy.sdk.model.motion.MotionReportPolicy
import me.meeshy.sdk.net.ApiError
import me.meeshy.sdk.net.NetworkResult
import org.junit.Test

/** Mes rapports de mode (#18742) : au changement confirmé, dédoublonnés, rappelés, jamais partage coupé. */
class MotionReporterTest {
    private val minute = 60_000L

    private class Harness(var now: Long = 1_800_000_000_000L, var sharing: Boolean? = true, var signedIn: Boolean = true) {
        val sent = mutableListOf<MotionReportBody>()
        var answer: (MotionReportBody) -> NetworkResult<MotionReportAckWire> = { NetworkResult.Success(MotionReportAckWire(true)) }
        val reporter = MotionReporter(
            MotionReporterPorts(
                send = { body -> sent += body; answer(body) },
                signedIn = { signedIn },
                sharingEnabled = { sharing },
                now = { now },
            ),
        )
    }

    private fun Harness.reading(mode: MotionMode = MotionMode.WALKING) = MotionReading(mode, now - minute, confident = true)

    @Test
    fun `un changement confirme part, le meme mode ne repart qu'au rappel`() = runTest {
        val h = Harness()
        assertThat(h.reporter.report(h.reading())).isTrue()
        h.now += minute
        assertThat(h.reporter.report(h.reading())).isFalse()
        h.now += MotionReportPolicy.MOVING_REMINDER_MS
        assertThat(h.reporter.report(h.reading())).isTrue()
        assertThat(h.sent.map { it.mode }).containsExactly("walking", "walking")
        assertThat(h.sent[1].since).isEqualTo(h.sent[0].since)
    }

    @Test
    fun `partage coupe ou inconnu, rien ne part et le dernier rapport s'oublie`() = runTest {
        val h = Harness()
        h.reporter.report(h.reading())
        h.sharing = false
        assertThat(h.reporter.report(h.reading(MotionMode.CYCLING))).isFalse()
        h.sharing = true
        assertThat(h.reporter.report(h.reading())).isTrue()
        assertThat(h.sent).hasSize(2)
        h.sharing = null
        assertThat(h.reporter.report(h.reading(MotionMode.AUTOMOTIVE))).isFalse()
    }

    @Test
    fun `occupe se retente, trop ancien se lache`() = runTest {
        val h = Harness()
        h.answer = { NetworkResult.Failure(ApiError("occupé", code = "MOTION_BUSY", httpStatus = 503)) }
        assertThat(h.reporter.report(h.reading())).isFalse()
        assertThat(h.reporter.nextReminderAt()).isNull()
        h.answer = { NetworkResult.Failure(ApiError("vieux", code = "MOTION_REPORT_TOO_OLD", httpStatus = 400)) }
        h.reporter.report(h.reading())
        h.reporter.report(h.reading())
        assertThat(h.sent).hasSize(2)
        assertThat(h.reporter.nextReminderAt()).isEqualTo(h.now + MotionReportPolicy.MOVING_REMINDER_MS)
    }
}
