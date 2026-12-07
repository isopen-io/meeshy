package me.meeshy.sdk.outbox.senders

import com.google.common.truth.Truth.assertThat
import io.mockk.coEvery
import io.mockk.coVerify
import io.mockk.mockk
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.conversation.MessageRepository
import me.meeshy.sdk.model.ApiResponse
import me.meeshy.sdk.model.outbox.DeletionRefusal
import me.meeshy.sdk.net.api.MessageApi
import me.meeshy.sdk.outbox.OutboxKind
import me.meeshy.sdk.outbox.OutboxLanes
import me.meeshy.sdk.outbox.SendFailureClassifier
import me.meeshy.sdk.outbox.SendResult
import okhttp3.ResponseBody.Companion.toResponseBody
import org.junit.Test
import retrofit2.HttpException
import retrofit2.Response

/**
 * Audit #19352 (A6), #22341 — what the gateway answers on `DELETE /messages/:id` for a message it no longer has
 * (`services/gateway/src/routes/messages-writes.ts`, `findFirst({ id, deletedAt: null })`), body for body, through the real
 * [DeleteMessageHandler]. The client is right against BOTH gateways (#9223):
 * - the production gateway (and `dev` before #22475): `sendNotFound(reply, 'Message non trouvé')`, WITHOUT a code. The client reads the
 *   synthetic `HTTP_404`, indistinguishable from a proxy's: retried, then exhausted on a reason that says nothing of the
 *   message, which therefore proves nothing — the tombstone and the plaintext stay (`ExhaustedMessageGestureTest`, ADR-039);
 * - the gateway of `dev` since #22475 (b1947e3985, not yet in production): the same 404 coded `MESSAGE_NOT_FOUND`, a definitive
 *   refusal that says the target is gone, the only one that lets the plaintext leave the vault.
 * A bare 404 (a proxy while the gateway restarts) is retried. A refusal the gateway serves only once it FOUND the message
 * (the signal channel's 409, #13790) proves it alive.
 */
class DeleteMessageGoneRefusalTest {

    private val messageRepository = mockk<MessageRepository>(relaxed = true)
    private val row = outboxRow(OutboxKind.DELETE_MESSAGE, targetId = "m1", lane = OutboxLanes.forMessage("c1"))

    private fun handlerAnswering(status: Int, body: String): DeleteMessageHandler {
        val api = mockk<MessageApi> {
            coEvery { delete("m1") } throws HttpException(Response.error<ApiResponse<Unit>>(status, body.toResponseBody()))
        }
        return DeleteMessageHandler(api, messageRepository)
    }

    /** The gateway of `dev` since #22475: its coded 404 is final, and read back as gone once the row is exhausted. */
    @Test
    fun `the gateway's 404 on a deletion is final and is read back as gone when the row is exhausted`() = runTest {
        val handler = handlerAnswering(404, """{"success":false,"error":"Message non trouvé","code":"MESSAGE_NOT_FOUND"}""")

        val result = handler.send(row)

        assertThat(result).isInstanceOf(SendResult.PermanentFailure::class.java)
        val reason = (result as SendResult.PermanentFailure).reason
        assertThat(SendFailureClassifier.refusedAsGone(reason)).isTrue()

        handler.onExhausted(row.copy(lastError = reason))

        coVerify(exactly = 1) {
            messageRepository.settleRefusedDeletion("c1", "m1", refusal = DeletionRefusal.GONE, refusalIsFresh = true)
        }
        coVerify(exactly = 0) { messageRepository.confirmDeletion(any()) }
    }

    /**
     * Audit D5 — what the production gateway serves today, as `dev` did before #22475: `sendNotFound(reply, 'Message non
     * trouvé')`, no `code`. The client reads it as the synthetic `HTTP_404`, not as the gateway's own word: the deletion is
     * retried, never « Refused: HTTP 404 », and its exhaustion says nothing of the message (#22341: nothing is decided on it).
     * This witness does not change now that #22475 is on `dev`: production until its promotion, an older gateway or a proxy keeps
     * answering without a code (#9223).
     */
    @Test
    fun `the gateway's 404 without a code is still retried, A6 waits for MESSAGE_NOT_FOUND`() = runTest {
        val handler = handlerAnswering(404, """{"success":false,"error":"Message non trouvé"}""")

        assertThat(handler.send(row)).isEqualTo(SendResult.TransientFailure)
    }

    /**
     * #13790, #22341 — the gateway refuses a plaintext deletion in an end-to-end conversation only AFTER it found the message
     * alive (`messageRefusesPlainErasure`, then `409 E2EE_SIGNAL_CHANNEL_REQUIRED`): final, and read back as a proof of life.
     */
    @Test
    fun `the gateway's signal channel refusal on a deletion is final and is read back as a proof the message exists`() = runTest {
        val handler = handlerAnswering(
            409,
            """{"success":false,"error":"Signal channel required","code":"E2EE_SIGNAL_CHANNEL_REQUIRED"}""",
        )

        val result = handler.send(row)

        assertThat(result).isInstanceOf(SendResult.PermanentFailure::class.java)
        val reason = (result as SendResult.PermanentFailure).reason
        assertThat(SendFailureClassifier.deletionRefusal(reason)).isEqualTo(DeletionRefusal.ALIVE)

        handler.onExhausted(row.copy(lastError = reason))

        coVerify(exactly = 1) {
            messageRepository.settleRefusedDeletion("c1", "m1", refusal = DeletionRefusal.ALIVE, refusalIsFresh = true)
        }
    }

    @Test
    fun `a 404 that does not come from the gateway is retried`() = runTest {
        val handler = handlerAnswering(404, "404 page not found")

        assertThat(handler.send(row)).isEqualTo(SendResult.TransientFailure)
    }
}
