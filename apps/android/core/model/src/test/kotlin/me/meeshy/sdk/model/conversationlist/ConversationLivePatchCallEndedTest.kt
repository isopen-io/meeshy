package me.meeshy.sdk.model.conversationlist

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.ApiConversation
import me.meeshy.sdk.model.preview.ConversationActiveCall
import org.junit.Test

/** #25892 — l'appel qu'un « Rejoindre » a trouvé fini quitte sa ligne : le bouton disparaît, sans attendre la trame. */
class ConversationLivePatchCallEndedTest {

    private fun row(callId: String?) = ApiConversation(
        id = "c1",
        type = "group",
        activeCall = callId?.let { ConversationActiveCall(id = it, kind = "audio", startedAt = "2026-12-22T10:00:00.000Z") },
    )

    @Test
    fun `the call found over leaves the row`() {
        assertThat(ConversationLivePatch.applyCallEnded(row("call-1"), "call-1")?.activeCall).isNull()
    }

    @Test
    fun `a newer call already on the row is kept`() {
        assertThat(ConversationLivePatch.applyCallEnded(row("call-2"), "call-1")).isNull()
    }

    @Test
    fun `a row without a call does not change`() {
        assertThat(ConversationLivePatch.applyCallEnded(row(null), "call-1")).isNull()
    }
}
