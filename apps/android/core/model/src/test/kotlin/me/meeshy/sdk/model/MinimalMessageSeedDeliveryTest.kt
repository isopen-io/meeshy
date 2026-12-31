package me.meeshy.sdk.model

import com.google.common.truth.Truth.assertThat
import kotlinx.serialization.json.Json
import me.meeshy.sdk.model.push.PushPayload
import org.junit.Test

class MinimalMessageSeedDeliveryTest {

    private val json = Json { ignoreUnknownKeys = true }

    private val newMessage = PushPayload(
        type = "new_message",
        messageId = "m1",
        conversationId = "c1",
        senderId = "u1",
        createdAt = "2026-06-01T10:00:00.000Z",
        body = "Petit message texte",
        content = "Hello",
        originalLanguage = "en",
    )

    @Test
    fun `une ligne semee par un push reste une graine, quel que soit ce que ce push savait du message`() {
        val pushes = listOf(
            newMessage,
            newMessage.copy(type = "message_reply", content = "Bonjour", originalLanguage = "fr"),
            newMessage.copy(effectFlags = 8),
            newMessage.copy(originalLanguage = null),
        )

        val seeds = pushes.map { checkNotNull(MinimalMessageSeed.fromPush(it)).toApiMessage() }

        assertThat(seeds.filterNot(MinimalMessageSeed::isStillSeed)).isEmpty()
    }

    @Test
    fun `le message que la passerelle remet n'est plus une graine, meme de texte identique`() {
        val delivered = json.decodeFromString<ApiMessage>(
            """{"id":"m1","conversationId":"c1","senderId":"p1","content":"Hello","originalLanguage":"en",
            "messageType":"text","createdAt":"2026-06-01T10:00:00.000Z",
            "sender":{"id":"p1","userId":"u1","displayName":"Ana","type":"user"},"translations":[]}""",
        )

        assertThat(MinimalMessageSeed.isStillSeed(delivered)).isFalse()
    }
}
