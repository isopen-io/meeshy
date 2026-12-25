package me.meeshy.sdk.model

import com.google.common.truth.Truth.assertThat
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import org.junit.Test

/** Chaque ligne que la conversation écrit sur elle-même se reconnaît, et elle seule (#26333). */
class ThreadNoticeKindTest {

    private val actor = """"actor":{"participantId":"p1","displayName":"Awa","isAnonymous":false}"""

    private fun kindOf(metadata: String, source: String = "system"): ThreadNoticeKind? = ThreadNoticeKind.of(
        ApiMessage(
            id = "m1",
            conversationId = "c1",
            content = "texte du serveur",
            messageType = source,
            messageSource = source,
            metadata = Json.parseToJsonElement("{$metadata}").jsonObject,
        ),
    )

    @Test
    fun `une trace dit son geste`() {
        assertThat(kindOf(""""kind":"conversation-trace",$actor,"action":"peek"""")).isEqualTo(ThreadNoticeKind.PEEK)
        assertThat(kindOf(""""kind":"conversation-trace",$actor,"action":"screenshot"""")).isEqualTo(ThreadNoticeKind.SCREENSHOT)
        assertThat(kindOf(""""kind":"conversation-trace",$actor,"action":"recording","count":3""")).isEqualTo(ThreadNoticeKind.RECORDING)
    }

    @Test
    fun `un reglage commun dit lequel`() {
        assertThat(kindOf(""""kind":"message-lifetime",$actor,"seconds":3600""")).isEqualTo(ThreadNoticeKind.LIFETIME)
        assertThat(kindOf(""""kind":"message-lifetime",$actor,"seconds":null""")).isEqualTo(ThreadNoticeKind.LIFETIME)
        assertThat(kindOf(""""kind":"conversation-background",$actor,"change":"reset"""")).isEqualTo(ThreadNoticeKind.BACKGROUND)
    }

    @Test
    fun `seules les traces sont des traces`() {
        assertThat(ThreadNoticeKind.entries.filter { it.isTrace })
            .containsExactly(ThreadNoticeKind.PEEK, ThreadNoticeKind.SCREENSHOT, ThreadNoticeKind.RECORDING)
    }

    @Test
    fun `un avis de capture, une forme illisible ou le message d'une personne n'en sont pas`() {
        assertThat(kindOf(""""kind":"content-capture",$actor,"action":"screenshot"""")).isNull()
        assertThat(kindOf(""""kind":"conversation-trace",$actor,"action":"inconnu"""")).isNull()
        assertThat(kindOf(""""kind":"conversation-trace",$actor,"action":"peek"""", source = "user")).isNull()
    }
}
