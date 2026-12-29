package me.meeshy.sdk.outbox.senders

import com.google.common.truth.Truth.assertThat
import io.mockk.coEvery
import io.mockk.coVerify
import io.mockk.mockk
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.conversation.MessageRepository
import me.meeshy.sdk.e2ee.InMemoryEndToEndRegimeLedger
import me.meeshy.sdk.model.socket.SocketAckRefusal
import me.meeshy.sdk.net.api.EditMessageRequest
import me.meeshy.sdk.net.api.MessageApi
import me.meeshy.sdk.net.api.ReactionApi
import me.meeshy.sdk.outbox.OutboxKind
import me.meeshy.sdk.outbox.OutboxKindHandler
import me.meeshy.sdk.outbox.OutboxPlaintextAdmission
import me.meeshy.sdk.outbox.ReactionPayload
import me.meeshy.sdk.outbox.SendResult
import me.meeshy.sdk.reaction.OwnReactionWithdrawals
import me.meeshy.sdk.socket.MessageGesture
import me.meeshy.sdk.socket.MessageGestureOutcome
import me.meeshy.sdk.socket.MessageGestureSending
import okhttp3.ResponseBody.Companion.toResponseBody
import org.junit.Test
import retrofit2.HttpException
import retrofit2.Response

/** Réagir, éditer et supprimer partent par la socket ouverte ; REST ne sert que lorsqu'elle n'a pas répondu ou pas tranché. */
class MessageGestureDeliveryTest {

    private val reactionApi = mockk<ReactionApi>()
    private val messageApi = mockk<MessageApi>()
    private val repository = mockk<MessageRepository>(relaxed = true)
    private val ledger = InMemoryEndToEndRegimeLedger()

    private class Socket(private val outcome: MessageGestureOutcome) : MessageGestureSending {
        val sent = mutableListOf<MessageGesture>()
        override suspend fun send(gesture: MessageGesture): MessageGestureOutcome = outcome.also { sent += gesture }
    }

    private fun refused(code: String) = MessageGestureOutcome.Refused(SocketAckRefusal(code = code))

    private fun handlers(socket: MessageGestureSending): Map<OutboxKind, OutboxKindHandler> = mapOf(
        OutboxKind.ADD_REACTION to
            AddReactionHandler(reactionApi, repository, senderJson, ledger, OwnReactionWithdrawals(), socket = socket),
        OutboxKind.REMOVE_REACTION to
            RemoveReactionHandler(reactionApi, repository, senderJson, ledger, OwnReactionWithdrawals(), socket = socket),
        OutboxKind.EDIT_MESSAGE to EditMessageHandler(messageApi, repository, senderJson, ledger, socket),
        OutboxKind.DELETE_MESSAGE to DeleteMessageHandler(messageApi, repository, ledger, socket = socket),
    )

    private fun row(kind: OutboxKind, language: String? = null) = outboxRow(
        kind,
        targetId = "m1",
        lane = "message:c1",
        payload = when (kind) {
            OutboxKind.EDIT_MESSAGE -> encodedPayload(EditMessageRequest("corrigé", language))
            else -> encodedPayload(ReactionPayload("🔥", conversationId = "c1"))
        },
    )

    private fun restAccepts() {
        coEvery { reactionApi.add(any()) } returns accepted(Unit)
        coEvery { reactionApi.remove(any(), any()) } returns accepted(Unit)
        coEvery { messageApi.edit(any(), any()) } returns accepted(mockk())
        coEvery { messageApi.delete(any()) } returns accepted(Unit)
    }

    private fun restCalls(times: Int) {
        coVerify(exactly = times) { reactionApi.add(any()) }
        coVerify(exactly = times) { reactionApi.remove(any(), any()) }
        coVerify(exactly = times) { messageApi.edit(any(), any()) }
        coVerify(exactly = times) { messageApi.delete(any()) }
    }

    @Test
    fun `socket ouverte, les quatre gestes ne coutent aucune requete`() = runTest {
        val socket = Socket(MessageGestureOutcome.Applied)

        handlers(socket).forEach { (kind, handler) -> assertThat(handler.send(row(kind))).isEqualTo(SendResult.Success) }

        assertThat(socket.sent).containsExactly(
            MessageGesture.React("m1", "🔥"),
            MessageGesture.Unreact("m1", "🔥"),
            MessageGesture.Edit("m1", "corrigé"),
            MessageGesture.Delete("m1"),
        )
        restCalls(times = 0)
        coVerify(exactly = 1) { repository.confirmDeletion("m1") }
    }

    @Test
    fun `sans socket ou sans accuse, chaque geste part une fois par sa route`() = runTest {
        restAccepts()
        handlers(Socket(MessageGestureOutcome.NotDelivered)).forEach { (kind, handler) ->
            assertThat(handler.send(row(kind))).isEqualTo(SendResult.Success)
        }
        restCalls(times = 1)

        handlers(Socket(MessageGestureOutcome.Unanswered)).forEach { (kind, handler) ->
            assertThat(handler.send(row(kind))).isEqualTo(SendResult.Success)
        }
        restCalls(times = 2)
    }

    @Test
    fun `un refus au code decisif rend le verdict de la route, sans la redemander`() = runTest {
        val add = handlers(Socket(refused("E2EE_SIGNAL_CHANNEL_REQUIRED"))).getValue(OutboxKind.ADD_REACTION)
        assertThat(add.send(row(OutboxKind.ADD_REACTION)))
            .isEqualTo(SendResult.PermanentFailure(OutboxPlaintextAdmission.REASON_SIGNAL_CHANNEL_REQUIRED))

        val edit = handlers(Socket(refused("E2EE_PLAINTEXT_REFUSED"))).getValue(OutboxKind.EDIT_MESSAGE)
        assertThat(edit.send(row(OutboxKind.EDIT_MESSAGE)))
            .isEqualTo(SendResult.PermanentFailure(OutboxPlaintextAdmission.REASON_END_TO_END))
        assertThat(ledger.isSealed("c1")).isTrue()

        val limited = handlers(Socket(refused("DAILY_REACTION_LIMIT"))).getValue(OutboxKind.ADD_REACTION)
        assertThat(limited.send(row(OutboxKind.ADD_REACTION))).isInstanceOf(SendResult.PermanentFailure::class.java)

        val hurried = handlers(Socket(refused("RATE_LIMITED"))).getValue(OutboxKind.DELETE_MESSAGE)
        assertThat(hurried.send(row(OutboxKind.DELETE_MESSAGE))).isEqualTo(SendResult.TransientFailure)

        restCalls(times = 0)
    }

    @Test
    fun `une edition qui change la langue la dit par REST, qu'une passerelle ancienne ne tait pas`() = runTest {
        restAccepts()
        val socket = Socket(MessageGestureOutcome.Applied)

        val result = handlers(socket).getValue(OutboxKind.EDIT_MESSAGE).send(row(OutboxKind.EDIT_MESSAGE, language = "en"))

        assertThat(result).isEqualTo(SendResult.Success)
        assertThat(socket.sent).isEmpty()
        coVerify(exactly = 1) { messageApi.edit("m1", EditMessageRequest("corrigé", "en")) }
    }

    @Test
    fun `une suppression dont l'accuse s'est perdu est faite quand REST ne trouve plus le message`() = runTest {
        val gone = """{"success":false,"error":"Message non trouvé","code":"MESSAGE_NOT_FOUND"}""".toResponseBody()
        coEvery { messageApi.delete("m1") } throws HttpException(Response.error<Any>(404, gone))

        val result = handlers(Socket(MessageGestureOutcome.Unanswered)).getValue(OutboxKind.DELETE_MESSAGE)
            .send(row(OutboxKind.DELETE_MESSAGE))

        assertThat(result).isEqualTo(SendResult.Success)
        coVerify(exactly = 1) { repository.confirmDeletion("m1") }
    }
}
