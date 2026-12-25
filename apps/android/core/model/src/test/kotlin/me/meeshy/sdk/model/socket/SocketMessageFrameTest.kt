package me.meeshy.sdk.model.socket

import com.google.common.truth.Truth.assertThat
import kotlinx.serialization.json.Json
import me.meeshy.sdk.model.ApiMessage
import org.junit.Test

class SocketMessageFrameTest {

    private val json = Json {
        ignoreUnknownKeys = true
        isLenient = true
        explicitNulls = false
        coerceInputValues = true
    }

    private fun frame(quote: String, named: String = ""","replyToId":"m0"""") =
        """{"_id":"r1","conversationId":"c1","senderId":"u1","content":"entendu","isEdited":true,"effectFlags":"4","inconnu":1$named$quote}"""

    private fun decoded(quote: String): ApiMessage = json.decodeFromString(SocketMessageFrame, frame(quote))

    @Test
    fun `a quote told as null is withdrawn, and the reply still names what it quoted`() {
        val message = decoded(quote = ""","replyTo":null""")

        assertThat(message.quoteWithdrawn).isTrue()
        assertThat(message.replyTo).isNull()
        assertThat(message.replyToId).isEqualTo("m0")
    }

    @Test
    fun `a quote the frame does not mention is not withdrawn`() {
        val message = decoded(quote = "")

        assertThat(message.quoteWithdrawn).isFalse()
        assertThat(message.replyTo).isNull()
    }

    @Test
    fun `a message that names no other withdraws nothing, null or not`() {
        val message = json.decodeFromString(SocketMessageFrame, frame(quote = ""","replyTo":null""", named = ""))

        assertThat(message.quoteWithdrawn).isFalse()
        assertThat(message.replyToId).isNull()
    }

    @Test
    fun `a served quote is read, and a malformed one withdraws nothing`() {
        assertThat(decoded(quote = ""","replyTo":{"id":"m0","content":"avant"}""").replyTo?.content).isEqualTo("avant")

        val malformed = decoded(quote = ""","replyTo":"m0"""")
        assertThat(malformed.replyTo).isNull()
        assertThat(malformed.quoteWithdrawn).isFalse()
    }

    @Test
    fun `the rest of the frame reads as any message`() {
        val quote = ""","replyTo":{"id":"m0","content":"avant"}"""

        assertThat(decoded(quote)).isEqualTo(json.decodeFromString(ApiMessage.serializer(), frame(quote)))
    }

    @Test
    fun `what a frame withdraws is never written with the message`() {
        val written = json.encodeToString(SocketMessageFrame, decoded(quote = ""","replyTo":null"""))

        assertThat(written).doesNotContain("quoteWithdrawn")
        assertThat(json.decodeFromString(SocketMessageFrame, written).quoteWithdrawn).isFalse()
    }
}
