package me.meeshy.sdk.model.sync

import com.google.common.truth.Truth.assertThat
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import me.meeshy.sdk.model.ApiMessage
import org.junit.Test

/** Les lignes qui ne sortent pas du fil : ni aperçu de liste, ni remontée (#26335). */
class ThreadOnlyLineTest {

    private val actor = """"actor":{"participantId":"p1","displayName":"Awa","isAnonymous":false}"""

    private fun line(metadata: String, messageSource: String? = "system") = ApiMessage(
        id = "m1",
        conversationId = "c1",
        messageType = "system",
        messageSource = messageSource,
        metadata = Json.parseToJsonElement(metadata).jsonObject,
    )

    private val trace = """{"kind":"conversation-trace",$actor,"action":"peek"}"""
    private val capture = """{"kind":"content-capture",$actor,"capturedMessageId":"m0","nature":"timed-flame","outcome":"announced",
        "captureKind":"screenshot","sentAt":"2026-10-07T12:05:00.000Z"}"""

    @Test
    fun `une trace et un avis de capture restent dans le fil`() {
        assertThat(ThreadOnlyLine.staysInTheThread(line(trace))).isTrue()
        assertThat(ThreadOnlyLine.staysInTheThread(line(capture))).isTrue()
    }

    @Test
    fun `un avis de reglage, une arrivee et un message en sortent`() {
        listOf(
            """{"kind":"message-lifetime",$actor,"seconds":3600}""",
            """{"kind":"conversation-background",$actor,"change":"set"}""",
            """{"kind":"member-left",$actor}""",
        ).forEach { assertThat(ThreadOnlyLine.staysInTheThread(line(it))).isFalse() }
        assertThat(ThreadOnlyLine.staysInTheThread(ApiMessage(id = "m2", conversationId = "c1", content = "salut"))).isFalse()
    }

    @Test
    fun `seule une trace ne compte pas en non lue`() {
        assertThat(ThreadOnlyLine.isTrace(line(trace))).isTrue()
        assertThat(ThreadOnlyLine.isTrace(line(capture))).isFalse()
    }

    @Test
    fun `un membre ne fabrique pas une ligne invisible de la liste`() {
        assertThat(ThreadOnlyLine.staysInTheThread(line(trace, messageSource = "user"))).isFalse()
    }
}
