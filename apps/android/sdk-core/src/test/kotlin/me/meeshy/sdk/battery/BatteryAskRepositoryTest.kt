package me.meeshy.sdk.battery

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.async
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.model.battery.BatteryAsk
import me.meeshy.sdk.model.battery.BatteryAskAnswer
import me.meeshy.sdk.model.battery.BatteryAskAnswerBody
import me.meeshy.sdk.model.battery.BatteryAskAnswerOutcome
import me.meeshy.sdk.model.battery.BatteryAskAnswerPayload
import me.meeshy.sdk.model.battery.BatteryAskAnswered
import me.meeshy.sdk.model.battery.BatteryAskBody
import me.meeshy.sdk.model.battery.BatteryAskLevel
import me.meeshy.sdk.model.battery.BatteryAskOutcome
import me.meeshy.sdk.model.battery.BatteryAskPayload
import me.meeshy.sdk.model.battery.BatteryAsker
import me.meeshy.sdk.model.battery.BatteryReportBody
import me.meeshy.sdk.model.socket.SocketAck
import me.meeshy.sdk.model.socket.SocketAckRefusal
import me.meeshy.sdk.net.ApiError
import me.meeshy.sdk.net.NetworkResult
import org.junit.Test

/** « Tu as la charge ? » : la socket d'abord, le REST sans socket ; la modale ; la réponse posée sur l'avatar. */
class BatteryAskRepositoryTest {
    private val askId = "0123456789abcdef0123456789abcdef"
    private val report = BatteryReportBody(level = 64, charging = false, lowPower = false, measuredAt = "2026-12-06T10:00:00Z")

    private class Harness(scope: TestScope, val report: BatteryReportBody?) {
        val asked = MutableSharedFlow<BatteryAsk>(extraBufferCapacity = 4)
        val answered = MutableSharedFlow<BatteryAskAnswered>(extraBufferCapacity = 4)
        var socketAck: SocketAck<*> = SocketAck.Accepted<Unit>(null)
        var restResult: NetworkResult<*> = NetworkResult.Success(Unit)
        val emittedAsks = mutableListOf<BatteryAskPayload>()
        val postedAsks = mutableListOf<Pair<String, BatteryAskBody>>()
        val emittedAnswers = mutableListOf<BatteryAskAnswerPayload>()
        val postedAnswers = mutableListOf<Pair<String, BatteryAskAnswerBody>>()
        val adopted = mutableListOf<BatteryAskAnswered>()
        val repository = BatteryAskRepository(
            BatteryAskPorts(
                asked = asked,
                answered = answered,
                emitAsk = { emittedAsks += it; socketAck },
                postAsk = { id, body -> postedAsks += id to body; restResult },
                emitAnswer = { emittedAnswers += it; socketAck },
                postAnswer = { id, body -> postedAnswers += id to body; restResult },
                report = { report },
                adopt = { adopted += it },
                now = { 0L },
            ),
            StandardTestDispatcher(scope.testScheduler),
        )
    }

    private fun ask() = BatteryAsk(askId, null, BatteryAsker("u1", "alice", "Alice", null), BatteryAskLevel(30, false, null))

    @Test
    fun `la demande part par la socket avec mon niveau`() = runTest {
        val h = Harness(this, report)

        assertThat(h.repository.ask("u2")).isEqualTo(BatteryAskOutcome.SENT)
        assertThat(h.emittedAsks.single()).isEqualTo(BatteryAskPayload("u2", report))
        assertThat(h.postedAsks).isEmpty()
    }

    @Test
    fun `sans socket la demande passe par le REST, un refus de socket n'est jamais rejoue`() = runTest {
        val h = Harness(this, report)
        h.socketAck = SocketAck.Refused(SocketAckRefusal.NO_SOCKET)

        assertThat(h.repository.ask("u2")).isEqualTo(BatteryAskOutcome.SENT)
        assertThat(h.postedAsks.single()).isEqualTo("u2" to BatteryAskBody(report))

        h.socketAck = SocketAck.Refused(SocketAckRefusal(code = "BATTERY_PULL_TOO_SOON"))
        assertThat(h.repository.ask("u2")).isEqualTo(BatteryAskOutcome.TOO_SOON)
        assertThat(h.postedAsks).hasSize(1)
    }

    @Test
    fun `un refus REST se dit par son code`() = runTest {
        val h = Harness(this, report)
        h.socketAck = SocketAck.Refused(SocketAckRefusal.NO_SOCKET)
        h.restResult = NetworkResult.Failure(ApiError(message = "x", code = "BATTERY_PULL_FORBIDDEN", httpStatus = 403))

        assertThat(h.repository.ask("u2")).isEqualTo(BatteryAskOutcome.FORBIDDEN)
    }

    @Test
    fun `battery asked ouvre la modale, fermer n'envoie rien et ne la rouvre pas`() = runTest {
        val h = Harness(this, report)
        testScheduler.runCurrent()

        h.asked.emit(ask())
        testScheduler.runCurrent()
        assertThat(h.repository.pending.value).isEqualTo(ask())

        h.repository.dismiss(askId)
        h.repository.offer(ask())

        assertThat(h.repository.pending.value).isNull()
        assertThat(h.emittedAnswers).isEmpty()
        assertThat(h.postedAnswers).isEmpty()
    }

    @Test
    fun `repondre ferme la modale et envoie mon niveau une fois`() = runTest {
        val h = Harness(this, report)
        h.repository.offer(ask())

        assertThat(h.repository.answer(askId, BatteryAskAnswer.YES)).isEqualTo(BatteryAskAnswerOutcome.DONE)

        assertThat(h.repository.pending.value).isNull()
        assertThat(h.emittedAnswers.single()).isEqualTo(BatteryAskAnswerPayload(askId, "yes", report))
    }

    @Test
    fun `l'action de la notification repond par le REST, une demande partie compte comme close`() = runTest {
        val h = Harness(this, report)
        h.restResult = NetworkResult.Failure(ApiError(message = "gone", code = "BATTERY_ASK_GONE", httpStatus = 410))

        assertThat(h.repository.answerFromNotification(askId, BatteryAskAnswer.NO)).isEqualTo(BatteryAskAnswerOutcome.DONE)
        assertThat(h.postedAnswers.single()).isEqualTo(askId to BatteryAskAnswerBody("no", report))
        assertThat(h.emittedAnswers).isEmpty()
    }

    @Test
    fun `sans lecture de batterie rien ne part`() = runTest {
        val h = Harness(this, report = null)

        assertThat(h.repository.answerFromNotification(askId, BatteryAskAnswer.YES)).isEqualTo(BatteryAskAnswerOutcome.FAILED)
        assertThat(h.postedAnswers).isEmpty()
    }

    @Test
    fun `la reponse recue se pose sur l'avatar et part au snackbar`() = runTest {
        val h = Harness(this, report)
        testScheduler.runCurrent()
        val answered = BatteryAskAnswered(askId, "u2", BatteryAskAnswer.YES, BatteryAskLevel(64, false, 1L), 2L)
        val received = async { h.repository.answers.first() }
        testScheduler.runCurrent()

        h.answered.emit(answered)
        testScheduler.runCurrent()

        assertThat(received.await()).isEqualTo(answered)
        assertThat(h.adopted.single()).isEqualTo(answered)
    }
}
