package me.meeshy.sdk.model

import com.google.common.truth.Truth.assertThat
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import org.junit.Test

/** #24124 — la lecture VALIDÉE d'un avis `call-action`, miroir de `parseCallActionNotice` (shared). */
class CallActionNoticeMetadataTest {

    private fun parse(raw: String) = CallActionNoticeMetadata.parse(Json.parseToJsonElement(raw) as JsonObject)

    private fun json(
        kind: String = "\"call-action\"",
        actor: String = """{"participantId":"p1","displayName":"Karim"}""",
        action: String = "\"screenshot\"",
        callId: String = "\"call-1\"",
    ) = """{"kind":$kind,"actor":$actor,"action":$action,"callId":$callId}"""

    @Test
    fun `a well formed notice decodes`() {
        val notice = parse(json())!!
        assertThat(notice.actor).isEqualTo(CallActionNoticeMetadata.Actor(participantId = "p1", displayName = "Karim"))
        assertThat(notice.action).isEqualTo(CallActionNoticeMetadata.Action.SCREENSHOT)
        assertThat(notice.callId).isEqualTo("call-1")
    }

    @Test
    fun `every wire action of the shared kit decodes to its own action`() {
        val wires = listOf(
            "screenshot",
            "screen-recording",
            "screen-recording-stopped",
            "screen-share",
            "screen-share-stopped",
            "call-recording-started",
            "call-recording-stopped",
        )
        val decoded = wires.map { parse(json(action = "\"$it\""))!!.action }
        assertThat(decoded).containsExactlyElementsIn(CallActionNoticeMetadata.Action.entries).inOrder()
    }

    @Test
    fun `the two stops of the 2026-12-16 directive decode to their own action`() {
        assertThat(parse(json(action = "\"screen-share-stopped\""))!!.action)
            .isEqualTo(CallActionNoticeMetadata.Action.SCREEN_SHARE_STOPPED)
        assertThat(parse(json(action = "\"screen-recording-stopped\""))!!.action)
            .isEqualTo(CallActionNoticeMetadata.Action.SCREEN_RECORDING_STOPPED)
    }

    @Test
    fun `invalid metadata is not a notice`() {
        assertThat(parse(json(kind = "\"content-capture\""))).isNull()
        assertThat(parse(json(action = "\"screen-photo\""))).isNull()
        assertThat(parse(json(action = "3"))).isNull()
        assertThat(parse(json(callId = "\"\""))).isNull()
        assertThat(parse(json(callId = "42"))).isNull()
        assertThat(parse(json(callId = "null"))).isNull()
        assertThat(parse(json(actor = """{"participantId":"","displayName":"Karim"}"""))).isNull()
        assertThat(parse(json(actor = """{"participantId":"p1","displayName":""}"""))).isNull()
        assertThat(parse(json(actor = """{"participantId":"p1"}"""))).isNull()
        assertThat(parse(json(actor = "\"Karim\""))).isNull()
        assertThat(parse("""{"kind":"call-action","actor":{"participantId":"p1","displayName":"Karim"},"action":"screenshot"}""")).isNull()
        assertThat(CallActionNoticeMetadata.parse(null)).isNull()
    }
}
