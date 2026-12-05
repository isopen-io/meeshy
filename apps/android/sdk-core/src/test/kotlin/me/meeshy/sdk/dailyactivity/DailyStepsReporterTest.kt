package me.meeshy.sdk.dailyactivity

import com.google.common.truth.Truth.assertThat
import java.time.Instant
import java.time.ZoneId
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.model.dailyactivity.DailyActivityReportAckWire
import me.meeshy.sdk.model.dailyactivity.DailyActivityReportBody
import me.meeshy.sdk.model.dailyactivity.DailyStepsSendOutcome
import me.meeshy.sdk.model.dailyactivity.StepsBaseline
import me.meeshy.sdk.net.ApiError
import me.meeshy.sdk.net.NetworkResult
import org.junit.Test

/** Le rapporteur de mes pas (#18750) : lecture sous accord seulement, envoi dédoublonné, base effacée sans accord. */
class DailyStepsReporterTest {
    private val paris = ZoneId.of("Europe/Paris")
    private val morning = Instant.parse("2026-12-04T08:00:00Z").toEpochMilli()

    private class FakeSource(var counter: Long? = 50_000L, override val available: Boolean = true, var granted: Boolean = true) : StepCounterSource {
        var reads = 0

        override fun permissionGranted(): Boolean = granted

        override suspend fun read(): Long? {
            reads++
            return counter
        }
    }

    private class MemoryStore(var stored: StepsBaseline? = null) : StepsBaselineStore {
        override fun read(): StepsBaseline? = stored

        override fun write(baseline: StepsBaseline?) {
            stored = baseline
        }
    }

    private class Harness(
        val source: FakeSource = FakeSource(),
        val store: MemoryStore = MemoryStore(),
        var consent: Boolean? = true,
        var result: (DailyActivityReportBody) -> NetworkResult<DailyActivityReportAckWire> = { NetworkResult.Success(DailyActivityReportAckWire(true, it.steps)) },
        var now: Long = 0L,
    ) {
        val sent = mutableListOf<DailyActivityReportBody>()
        var reloads = 0
        val reporter = DailyStepsReporter(
            DailyStepsReporterPorts(
                send = { body -> sent += body; result(body) },
                viewerId = { "me" },
                consentCurrent = { consent },
                reloadConsent = { reloads++ },
                source = source,
                store = store,
                now = { now },
                zone = { ZoneId.of("Europe/Paris") },
            ),
        )
    }

    @Test
    fun `sans accord courant, le podometre n'est pas lu et la base du jour est effacee`() = runTest {
        val h = Harness(consent = false, store = MemoryStore(StepsBaseline("me", "2026-12-04", 1, 0, 1)), now = morning)
        assertThat(h.reporter.report(foreground = true)).isNull()
        assertThat(h.source.reads).isEqualTo(0)
        assertThat(h.store.stored).isNull()
        assertThat(h.sent).isEmpty()
    }

    @Test
    fun `au second plan, sans autorisation ou sans capteur, rien ne se lit`() = runTest {
        val background = Harness(now = morning)
        assertThat(background.reporter.report(foreground = false)).isNull()
        val denied = Harness(source = FakeSource(granted = false), now = morning)
        assertThat(denied.reporter.report(foreground = true)).isNull()
        val absent = Harness(source = FakeSource(available = false), now = morning)
        assertThat(absent.reporter.report(foreground = true)).isNull()
        assertThat(background.source.reads + denied.source.reads + absent.source.reads).isEqualTo(0)
    }

    @Test
    fun `les pas partent arrondis, une fois, puis seulement quand la centaine change apres quinze minutes`() = runTest {
        val h = Harness(now = morning)
        assertThat(h.reporter.report(true)).isEqualTo(DailyStepsSendOutcome.ACCEPTED)
        h.source.counter = 56_450L
        h.now = morning + 5 * 60_000L
        assertThat(h.reporter.report(true)).isNull()
        h.now = morning + 15 * 60_000L
        assertThat(h.reporter.report(true)).isEqualTo(DailyStepsSendOutcome.ACCEPTED)
        h.now = morning + 40 * 60_000L
        assertThat(h.reporter.report(true)).isNull()
        assertThat(h.sent).containsExactly(
            DailyActivityReportBody("2026-12-04", 0, null, paris.id),
            DailyActivityReportBody("2026-12-04", 6_400, null, paris.id),
        ).inOrder()
    }

    @Test
    fun `un refus d'accord relit l'accord, un refus occupe se retente`() = runTest {
        val h = Harness(now = morning, result = { NetworkResult.Failure(ApiError("non", code = "ACTIVITY_CONSENT_REQUIRED", httpStatus = 403)) })
        assertThat(h.reporter.report(true)).isEqualTo(DailyStepsSendOutcome.CONSENT_REQUIRED)
        assertThat(h.reloads).isEqualTo(1)
        h.result = { NetworkResult.Failure(ApiError("occupé", code = "ACTIVITY_BUSY", httpStatus = 503)) }
        assertThat(h.reporter.report(true)).isEqualTo(DailyStepsSendOutcome.RETRY)
        h.result = { NetworkResult.Success(DailyActivityReportAckWire(true, it.steps)) }
        assertThat(h.reporter.report(true)).isEqualTo(DailyStepsSendOutcome.ACCEPTED)
        assertThat(h.sent).hasSize(3)
    }

    @Test
    fun `la deconnexion oublie la base du jour`() = runTest {
        val h = Harness(now = morning)
        h.reporter.report(true)
        assertThat(h.store.stored).isNotNull()
        h.reporter.clear()
        assertThat(h.store.stored).isNull()
    }
}
