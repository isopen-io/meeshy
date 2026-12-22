package me.meeshy.app.navigation

import android.net.Uri
import com.google.common.truth.Truth.assertThat
import me.meeshy.app.conversations.ConversationRowJoinRequest
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/** #23770 — « Rejoindre » depuis la liste : la sonnerie répondue d'office, avec le groupe que la ligne connaît. */
@RunWith(RobolectricTestRunner::class)
class CallRouteRejoinFromListTest {

    private fun request(group: Boolean) = ConversationRowJoinRequest(
        callId = "call-1",
        conversationId = "c1",
        callerName = if (group) "Équipe" else "Ada",
        callerId = "ada",
        isVideo = true,
        isGroupConversation = group,
        groupTitle = if (group) "Équipe" else null,
    )

    @Test
    fun `the list joins the server call as an incoming call answered at once`() {
        val uri = Uri.parse(CallRoute.rejoinFromList(request(group = false)))

        assertThat(uri.getQueryParameter(CallRoute.CALL_ID_ARG)).isEqualTo("call-1")
        assertThat(uri.getQueryParameter(CallRoute.INCOMING_ARG)).isEqualTo("true")
        assertThat(uri.getQueryParameter(CallRoute.ANSWER_ARG)).isEqualTo("true")
        assertThat(uri.getQueryParameter(CallRoute.VIDEO_ARG)).isEqualTo("true")
        assertThat(uri.getQueryParameter(CallRoute.GROUP_ARG)).isNull()
    }

    @Test
    fun `a group call carries its group conversation and its name`() {
        val uri = Uri.parse(CallRoute.rejoinFromList(request(group = true)))

        assertThat(uri.getQueryParameter(CallRoute.GROUP_ARG)).isEqualTo("true")
        assertThat(uri.getQueryParameter(CallRoute.GROUP_TITLE_ARG)).isEqualTo("Équipe")
    }
}
