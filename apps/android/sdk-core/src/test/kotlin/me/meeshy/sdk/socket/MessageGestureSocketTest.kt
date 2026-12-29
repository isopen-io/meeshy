package me.meeshy.sdk.socket

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.model.socket.SocketAckCodes
import org.json.JSONObject
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

@RunWith(RobolectricTestRunner::class)
class MessageGestureSocketTest {

    private class Transport(override val isConnected: Boolean = true, private val reply: String? = null) : AckTransport {
        val emitted = mutableListOf<Pair<String, String>>()
        override fun emit(event: String, data: JSONObject, ack: (Array<Any>) -> Unit) {
            emitted += event to listOf("messageId", "emoji", "content").filter(data::has).joinToString { "$it=${data.getString(it)}" }
            reply?.let { ack(arrayOf(JSONObject(it))) }
        }
    }

    private fun socket(transport: Transport) = MessageGestureSocket(SocketAckEmitter(transport), timeoutMs = 1_000)

    @Test
    fun `chaque geste part sur son evenement avec ce que la passerelle lit`() = runTest {
        val transport = Transport(reply = """{"success":true}""")
        val gestures = listOf(
            MessageGesture.React("m1", "🔥"),
            MessageGesture.Unreact("m1", "🔥"),
            MessageGesture.Edit("m1", "corrigé"),
            MessageGesture.Delete("m1"),
        )

        val outcomes = gestures.map { socket(transport).send(it) }

        assertThat(outcomes.toSet()).containsExactly(MessageGestureOutcome.Applied)
        assertThat(transport.emitted).containsExactly(
            "reaction:add" to "messageId=m1, emoji=🔥",
            "reaction:remove" to "messageId=m1, emoji=🔥",
            "message:edit" to "messageId=m1, content=corrigé",
            "message:delete" to "messageId=m1",
        ).inOrder()
    }

    @Test
    fun `sans socket rien ne part, et sans accuse le geste reste sans reponse`() = runTest {
        val absent = Transport(isConnected = false)
        assertThat(socket(absent).send(MessageGesture.Delete("m1"))).isEqualTo(MessageGestureOutcome.NotDelivered)
        assertThat(absent.emitted).isEmpty()

        assertThat(socket(Transport()).send(MessageGesture.Delete("m1"))).isEqualTo(MessageGestureOutcome.Unanswered)
    }

    @Test
    fun `seul un code decisif tranche, un refus muet ou inconnu revient a REST`() = runTest {
        val decisive = listOf("E2EE_PLAINTEXT_REFUSED", "E2EE_SIGNAL_CHANNEL_REQUIRED", SocketAckCodes.RATE_LIMITED, SocketAckCodes.DAILY_REACTION_LIMIT)
        decisive.forEach { code ->
            val outcome = socket(Transport(reply = """{"success":false,"code":"$code"}""")).send(MessageGesture.React("m1", "🔥"))
            assertThat((outcome as MessageGestureOutcome.Refused).refusal.code).isEqualTo(code)
        }
        listOf("""{"success":false,"error":"Message not found"}""", """{"success":false,"code":"EDIT_WINDOW_EXPIRED"}""").forEach { reply ->
            assertThat(socket(Transport(reply = reply)).send(MessageGesture.Edit("m1", "x"))).isEqualTo(MessageGestureOutcome.NotDelivered)
        }
    }
}
