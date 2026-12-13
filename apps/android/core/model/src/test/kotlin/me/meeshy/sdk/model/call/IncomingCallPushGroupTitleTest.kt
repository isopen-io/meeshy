package me.meeshy.sdk.model.call

import com.google.common.truth.Truth.assertThat
import org.junit.Test

/**
 * #23798 — le push d'appel FCM sert, pour un groupe titré, la clé additive `conversationTitle`. La sonnerie réveillée par
 * le push en tire le nom du groupe par la MÊME loi que celle de `call:initiated` (#23709) : groupe déclaré seulement,
 * titre trimé, jamais blanc. Une passerelle antérieure (sans la clé) rend exactement le push d'avant.
 */
class IncomingCallPushGroupTitleTest {

    private fun data(vararg extra: Pair<String, String>): Map<String, String> =
        mapOf("type" to "call", "callId" to "call-1", "conversationId" to "g-1", "callerName" to "Alice") + extra

    private fun groupTitleOf(vararg extra: Pair<String, String>): String? =
        IncomingCallPushParser.parse(data(*extra))?.groupTitle

    @Test
    fun `#23798 a group call push carries the group title it is served`() {
        assertThat(groupTitleOf("conversationType" to "group", "conversationTitle" to "Design Team")).isEqualTo("Design Team")
    }

    @Test
    fun `#23798 the served title is trimmed`() {
        assertThat(groupTitleOf("conversationType" to "group", "conversationTitle" to "  Design Team \n")).isEqualTo("Design Team")
    }

    @Test
    fun `#23798 an invitation into a duo made group carries the title too`() {
        assertThat(groupTitleOf("isGroup" to "true", "conversationTitle" to "Design Team")).isEqualTo("Design Team")
    }

    @Test
    fun `#23798 a one-to-one push never carries a stray title`() {
        assertThat(groupTitleOf("conversationType" to "direct", "conversationTitle" to "Alice")).isNull()
        assertThat(groupTitleOf("conversationType" to "dm", "isGroup" to "true", "conversationTitle" to "Alice")).isNull()
        assertThat(groupTitleOf("conversationTitle" to "Alice")).isNull()
    }

    @Test
    fun `#23798 a blank title is no title`() {
        assertThat(groupTitleOf("conversationType" to "group", "conversationTitle" to "   ")).isNull()
        assertThat(groupTitleOf("conversationType" to "group", "conversationTitle" to "")).isNull()
    }

    @Test
    fun `#23798 a title with reserved characters is kept verbatim`() {
        assertThat(groupTitleOf("conversationType" to "group", "conversationTitle" to "R&D / 100% Café"))
            .isEqualTo("R&D / 100% Café")
    }

    @Test
    fun `#23798 a push without the key is exactly the push of an older gateway`() {
        val parsed = IncomingCallPushParser.parse(data("conversationType" to "group"))

        assertThat(parsed).isEqualTo(
            IncomingCallPush(callId = "call-1", conversationId = "g-1", callerName = "Alice", conversationType = "group"),
        )
        assertThat(parsed?.groupTitle).isNull()
    }

    @Test
    fun `#23798 the push and the socket ring read the title by the same law`() {
        val titles = listOf("Design Team", "  Design Team ", "", "   ", "R&D / 100%")
        val types = listOf("group", "direct", "dm", null)

        titles.forEach { title ->
            types.forEach { type ->
                val push = IncomingCallPushParser.parse(
                    data("conversationTitle" to title) + listOfNotNull(type?.let { "conversationType" to it }),
                )
                val ring = WaitingCall.from(
                    CallInitiatedPayload(callId = "call-1", conversationType = type, conversationTitle = title),
                )
                assertThat(push?.groupTitle).isEqualTo(ring?.groupTitle)
            }
        }
    }
}
