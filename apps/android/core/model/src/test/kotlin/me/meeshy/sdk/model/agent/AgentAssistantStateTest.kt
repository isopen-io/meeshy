package me.meeshy.sdk.model.agent

import com.google.common.truth.Truth.assertThat
import kotlinx.serialization.SerializationException
import kotlinx.serialization.json.Json
import org.junit.Assert.assertThrows
import org.junit.Test

/** Ce que l'écran croit de `GET /me/agent` (#24284) : une nouveauté se tolère, un accord illisible jamais. */
class AgentAssistantStateTest {

    private val wire = Json { ignoreUnknownKeys = true; isLenient = true; explicitNulls = false; coerceInputValues = true }

    private fun read(
        granted: String = "true",
        settings: String = """{"tone":"calm","length":"long","language":"es","interests":["cuisine"],"avoid":["politique"]}""",
    ): AgentAssistantState = wire.decodeFromString(
        AgentAssistantState.serializer(),
        """{"available":true,"provider":"openai","granted":$granted,"grantedAt":"2026-12-20T08:00:00.000Z",
            "policyVersion":"v1","conversationId":"c1","quota":{"limit":30,"remaining":7},"settings":$settings,"later":1}""",
    )

    @Test
    fun `the whole state is read as the gateway serves it`() {
        assertThat(read()).isEqualTo(
            AgentAssistantState(
                available = true,
                provider = "openai",
                granted = true,
                policyVersion = "v1",
                conversationId = "c1",
                quota = AgentQuota(limit = 30, remaining = 7),
                settings = AgentSettings(AgentTone.CALM, AgentReplyLength.LONG, "es", listOf("cuisine"), listOf("politique")),
            ),
        )
    }

    @Test
    fun `a tone or a length this version does not know reads as the default and keeps the rest`() {
        val settings = read(
            settings = """{"tone":"poetic","length":"epic","language":"es","interests":["cuisine"],"avoid":[]}""",
        ).settings

        assertThat(settings).isEqualTo(AgentSettings.DEFAULTS.copy(language = "es", interests = listOf("cuisine")))
    }

    @Test
    fun `a missing setting only loses its own value`() {
        assertThat(read(settings = """{"length":"medium"}""").settings)
            .isEqualTo(AgentSettings.DEFAULTS.copy(length = AgentReplyLength.MEDIUM))
    }

    @Test
    fun `an unreadable consent fails the read instead of guessing it`() {
        listOf("\"maybe\"", "null", "{}").forEach { granted ->
            assertThrows(granted, SerializationException::class.java) { read(granted = granted) }
        }
    }

    @Test
    fun `a state without its consent or its policy version is not a state`() {
        listOf(
            """{"available":true,"policyVersion":"v1","quota":{"limit":1,"remaining":1},"settings":{}}""",
            """{"available":true,"granted":false,"quota":{"limit":1,"remaining":1},"settings":{}}""",
        ).forEach { body ->
            assertThrows(body, SerializationException::class.java) { wire.decodeFromString(AgentAssistantState.serializer(), body) }
        }
    }

    @Test
    fun `a state kept on the device reads back as it was`() {
        val kept = read()
        val payload = Json.encodeToString(AgentAssistantState.serializer(), kept)

        assertThat(Json.decodeFromString(AgentAssistantState.serializer(), payload)).isEqualTo(kept)
    }
}
