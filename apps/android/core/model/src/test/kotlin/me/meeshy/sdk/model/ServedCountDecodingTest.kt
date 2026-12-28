package me.meeshy.sdk.model

import com.google.common.truth.Truth.assertThat
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.Json
import org.junit.Test

/** #26446 — un compteur servi hors bornes ne fait tomber ni la page de messages, ni la pièce qui le porte. */
class ServedCountDecodingTest {

    private val json = Json {
        ignoreUnknownKeys = true
        isLenient = true
        explicitNulls = false
        coerceInputValues = true
    }

    private fun page(count: String): List<ApiMessage> = json.decodeFromString(
        ListSerializer(ApiMessage.serializer()),
        """[{"id":"m1","conversationId":"c1","viewOnceCount":$count,"attachments":[{"id":"a1","isViewOnce":true,
            "maxViewOnceCount":$count,"viewOnceCount":$count}]},{"id":"m2","conversationId":"c1"}]""",
    )

    private fun counts(count: String): List<Int?> {
        val messages = page(count)
        assertThat(messages.map { it.id }).containsExactly("m1", "m2").inOrder()
        val piece = messages.first().attachments.orEmpty().single()
        assertThat(piece.isViewOnce).isTrue()
        return listOf(messages.first().viewOnceCount, piece.maxViewOnceCount, piece.viewOnceCount)
    }

    @Test
    fun `a count above the ceiling is brought back to it, and an ordinary one is kept`() {
        listOf("2147483648", "9007199254740991", "1e40").forEach { above ->
            assertThat(counts(above)).containsExactly(Int.MAX_VALUE, Int.MAX_VALUE, Int.MAX_VALUE)
        }
        assertThat(counts("3")).containsExactly(3, 3, 3)
        assertThat(counts("2147483647")).containsExactly(Int.MAX_VALUE, Int.MAX_VALUE, Int.MAX_VALUE)
    }

    @Test
    fun `an unreadable or absent count is absent, never fatal`() {
        listOf("null", "\"abc\"", "{}").forEach { count -> assertThat(counts(count)).containsExactly(0, null, null).inOrder() }
    }

    @Test
    fun `a consumption announced above the ceiling is still read, and a kept message survives the round trip`() {
        val event = json.decodeFromString(
            MessageConsumedEvent.serializer(),
            """{"messageId":"m1","conversationId":"c1","viewOnceCount":2147483648,"maxViewOnceCount":2147483648}""",
        )
        assertThat(listOf(event.viewOnceCount, event.maxViewOnceCount)).containsExactly(Int.MAX_VALUE, Int.MAX_VALUE)
        val kept = page("4").first()
        assertThat(json.decodeFromString(ApiMessage.serializer(), json.encodeToString(ApiMessage.serializer(), kept))).isEqualTo(kept)
    }
}
