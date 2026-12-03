package me.meeshy.sdk.localtime

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.model.localtime.LocalTimeAckWire
import me.meeshy.sdk.model.localtime.LocalTimeReportBody
import me.meeshy.sdk.net.ApiError
import me.meeshy.sdk.net.NetworkResult
import org.junit.Test

/** Le rapport du fuseau (#18739) : au démarrage authentifié, puis seulement quand il change depuis le dernier envoi RÉUSSI. */
class LocalTimeReporterTest {
    private class Harness {
        var zone: String? = "Europe/Paris"
        var signedIn = true
        var accept = true
        val sent = mutableListOf<LocalTimeReportBody>()
        val reporter = LocalTimeReporter(
            LocalTimeReporterPorts(
                reader = { zone },
                send = { body ->
                    sent += body
                    if (accept) NetworkResult.Success(LocalTimeAckWire(body.timeZone)) else NetworkResult.Failure(ApiError("hors ligne"))
                },
                signedIn = { signedIn },
            ),
        )
    }

    @Test
    fun `le premier rapport part, le meme fuseau ne repart pas, un voyage repart`() = runTest {
        val h = Harness()
        assertThat(h.reporter.report()).isTrue()
        assertThat(h.reporter.report()).isFalse()
        h.zone = "Asia/Tokyo"
        assertThat(h.reporter.report()).isTrue()
        assertThat(h.sent).containsExactly(LocalTimeReportBody("Europe/Paris"), LocalTimeReportBody("Asia/Tokyo")).inOrder()
    }

    @Test
    fun `un envoi refuse se retente au rapport suivant`() = runTest {
        val h = Harness()
        h.accept = false
        assertThat(h.reporter.report()).isFalse()
        h.accept = true
        assertThat(h.reporter.report()).isTrue()
        assertThat(h.sent).hasSize(2)
    }

    @Test
    fun `rien hors session, rien pour un fuseau illisible`() = runTest {
        val h = Harness()
        h.signedIn = false
        assertThat(h.reporter.report()).isFalse()
        h.signedIn = true
        h.zone = "GMT+09:00"
        assertThat(h.reporter.report()).isFalse()
        h.zone = null
        assertThat(h.reporter.report()).isFalse()
        assertThat(h.sent).isEmpty()
    }

    @Test
    fun `un autre compte rapporte de nouveau le meme fuseau`() = runTest {
        val h = Harness()
        h.reporter.report()
        h.reporter.clear()
        assertThat(h.reporter.report()).isTrue()
        assertThat(h.sent).hasSize(2)
    }
}
