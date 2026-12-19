package me.meeshy.sdk.sleep

import com.google.common.truth.Truth.assertThat
import java.time.LocalDateTime
import java.time.ZoneId
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.model.sleep.DeviceSignal
import me.meeshy.sdk.model.sleep.DeviceSignalKind
import me.meeshy.sdk.model.sleep.SleepLedger
import me.meeshy.sdk.model.sleep.SleepReportAckWire
import me.meeshy.sdk.model.sleep.SleepReportBody
import me.meeshy.sdk.model.sleep.SleepStateValue
import me.meeshy.sdk.net.ApiError
import me.meeshy.sdk.net.NetworkResult
import org.junit.Test

/** Mes rapports de sommeil (#18740) : rien sans accord, les passages déduits dans l'ordre, la correction manuelle. */
class SleepReporterTest {
    private val paris = ZoneId.of("Europe/Paris")

    private fun at(day: Int, h: Int, m: Int): Long = LocalDateTime.of(2026, 11, day, h, m).atZone(paris).toInstant().toEpochMilli()

    private class MemoryStore(var stored: SleepLedger? = null) : SleepLedgerStore {
        override fun read(): SleepLedger? = stored

        override fun write(ledger: SleepLedger?) {
            stored = ledger
        }
    }

    private inner class Harness(val store: MemoryStore = MemoryStore()) {
        var now = at(29, 23, 0)
        var consent: Boolean? = true
        var answer: (SleepReportBody) -> NetworkResult<SleepReportAckWire> = { NetworkResult.Success(SleepReportAckWire(recorded = true)) }
        val sent = mutableListOf<SleepReportBody>()
        val reporter = SleepReporter(
            SleepReporterPorts(
                send = { body -> sent += body; answer(body) },
                signedIn = { true },
                consentCurrent = { consent },
                store = store,
                now = { now },
                zone = { paris },
            ),
        )

        suspend fun night() {
            reporter.record(DeviceSignal(DeviceSignalKind.POWER_CONNECTED, at(29, 23, 0)))
            now = at(29, 23, 10)
            reporter.record(DeviceSignal(DeviceSignalKind.SCREEN_OFF, at(29, 23, 10)))
            now = at(30, 7, 5)
            reporter.record(DeviceSignal(DeviceSignalKind.USER_ACTIVE, at(30, 7, 5)))
        }
    }

    @Test
    fun `une nuit part en deux rapports deduits, dans l'ordre, une seule fois`() = runTest {
        val h = Harness()
        h.night()
        assertThat(h.sent.map { it.state to it.source }).containsExactly("asleep" to "inferred", "awake" to "inferred").inOrder()
        assertThat(h.reporter.report()).isTrue()
        assertThat(h.sent).hasSize(2)
        assertThat(h.reporter.ownState.value?.state).isEqualTo(SleepStateValue.AWAKE)
    }

    @Test
    fun `sans accord courant, rien ne part et rien n'est perdu`() = runTest {
        val h = Harness()
        h.consent = null
        h.night()
        h.consent = false
        assertThat(h.reporter.report()).isFalse()
        assertThat(h.sent).isEmpty()
        h.consent = true
        assertThat(h.reporter.report()).isTrue()
        assertThat(h.sent).hasSize(2)
    }

    @Test
    fun `la passerelle occupee garde la file, un rapport trop ancien est ecarte`() = runTest {
        val h = Harness()
        h.answer = { NetworkResult.Failure(ApiError("occupé", code = "SLEEP_BUSY", httpStatus = 503)) }
        h.night()
        assertThat(h.reporter.report()).isFalse()
        h.answer = { body -> if (body.state == "asleep") NetworkResult.Failure(ApiError("vieux", code = "SLEEP_REPORT_TOO_OLD", httpStatus = 400)) else NetworkResult.Success(SleepReportAckWire(true)) }
        h.sent.clear()
        assertThat(h.reporter.report()).isTrue()
        assertThat(h.sent.map { it.state }).containsExactly("asleep", "awake").inOrder()
        h.sent.clear()
        assertThat(h.reporter.report()).isTrue()
        assertThat(h.sent).isEmpty()
    }

    @Test
    fun `la correction manuelle part datee de maintenant, et l'inference d'avant ne la contredit pas`() = runTest {
        val h = Harness()
        h.consent = false
        h.night()
        h.consent = true
        h.now = at(30, 7, 30)
        assertThat(h.reporter.correct(SleepStateValue.AWAKE)).isEqualTo(SleepCorrectionOutcome.SENT)
        assertThat(h.sent.single().source).isEqualTo("manual")
        assertThat(h.reporter.report()).isTrue()
        assertThat(h.sent).hasSize(1)
    }

    @Test
    fun `sans accord la correction le dit, et le refus de la passerelle aussi`() = runTest {
        val h = Harness()
        h.consent = false
        assertThat(h.reporter.correct(SleepStateValue.ASLEEP)).isEqualTo(SleepCorrectionOutcome.CONSENT_REQUIRED)
        h.consent = true
        h.answer = { NetworkResult.Failure(ApiError("accord", code = "SLEEP_CONSENT_REQUIRED", httpStatus = 403)) }
        assertThat(h.reporter.correct(SleepStateValue.ASLEEP)).isEqualTo(SleepCorrectionOutcome.CONSENT_REQUIRED)
    }

    @Test
    fun `le registre survit au processus, et le changement de compte l'efface`() = runTest {
        val first = Harness()
        first.night()
        val second = Harness(first.store)
        second.now = at(30, 7, 6)
        assertThat(second.reporter.report()).isTrue()
        assertThat(second.sent).isEmpty()
        assertThat(second.reporter.ownState.value?.state).isEqualTo(SleepStateValue.AWAKE)
        second.reporter.clear()
        assertThat(first.store.stored).isNull()
        assertThat(second.reporter.ownState.value).isNull()
    }
}
