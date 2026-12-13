package me.meeshy.app.navigation

import android.net.Uri
import com.google.common.truth.Truth.assertThat
import me.meeshy.app.calls.CallConfig
import me.meeshy.sdk.model.call.WaitingCall
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/**
 * #23632 — la conversation de groupe voyage avec la route d'appel : la sonnerie du socket, le push et le fil d'où
 * l'on appelle la disent, et l'écran d'appel la remet au maillage sans attendre une sonde. Une route qui ne la dit
 * pas est exactement celle d'avant : l'argument n'apparaît que pour un groupe.
 */
@RunWith(RobolectricTestRunner::class)
class CallRouteGroupConversationTest {

    private fun configOf(route: String): CallConfig {
        val uri = Uri.parse(route)
        return CallRoute.config(
            conversationId = uri.getQueryParameter(CallRoute.CONVERSATION_ID_ARG),
            peerName = uri.getQueryParameter(CallRoute.PEER_NAME_ARG),
            isVideo = uri.getQueryParameter(CallRoute.VIDEO_ARG)?.toBoolean(),
            callId = uri.getQueryParameter(CallRoute.CALL_ID_ARG),
            incoming = uri.getQueryParameter(CallRoute.INCOMING_ARG)?.toBoolean() ?: false,
            peerId = uri.getQueryParameter(CallRoute.PEER_ID_ARG),
            isGroupConversation = uri.getQueryParameter(CallRoute.GROUP_ARG)?.toBoolean() ?: false,
        )
    }

    @Test
    fun `#23632 an incoming ring in a group carries its group conversation to the call screen`() {
        val route = CallRoute.incoming("call-1", "group-1", "Ada", isVideo = false, isGroupConversation = true)

        assertThat(configOf(route).isGroupConversation).isTrue()
    }

    @Test
    fun `#23632 an outgoing call placed from a group carries its group conversation to the call screen`() {
        val route = CallRoute.path("group-1", "Design", isVideo = true, isGroupConversation = true)

        assertThat(configOf(route).isGroupConversation).isTrue()
        assertThat(configOf(route).isOutgoing).isTrue()
    }

    @Test
    fun `#23632 a route that says nothing of the conversation is unchanged and declares no group`() {
        assertThat(CallRoute.path("direct-1", "Ada", isVideo = false))
            .isEqualTo("call?conversationId=direct-1&peerName=Ada&video=false")
        assertThat(CallRoute.incoming("call-1", "direct-1", "Ada", isVideo = false))
            .doesNotContain(CallRoute.GROUP_ARG)
        assertThat(configOf(CallRoute.path("direct-1", "Ada", isVideo = false)).isGroupConversation).isFalse()
    }

    @Test
    fun `#23632 re-opening a call from the pill keeps its group conversation, incoming and outgoing`() {
        val incoming = CallConfig("ada", "Ada", isVideo = false, isOutgoing = false, conversationId = "g-1", callId = "c-1", isGroupConversation = true)
        val outgoing = incoming.copy(isOutgoing = true, callId = "")

        assertThat(configOf(CallRoute.reopen(incoming)).isGroupConversation).isTrue()
        assertThat(configOf(CallRoute.reopen(outgoing)).isGroupConversation).isTrue()
    }

    @Test
    fun `#23632 the call screen pattern declares the group argument`() {
        assertThat(CallRoute.PATTERN).contains("${CallRoute.GROUP_ARG}={${CallRoute.GROUP_ARG}}")
    }

    @Test
    fun `#23632 a socket ring in a group conversation reaches the call screen as a group`() {
        val route = LaunchRouter.routeIncomingSocketOffer(
            offer = WaitingCall(callId = "c-1", callerId = "u1", callerName = "Bob", isVideo = false, conversationId = "g-1", isGroupConversation = true),
            currentRoute = Routes.CONVERSATIONS,
        )!!

        assertThat(configOf(route).isGroupConversation).isTrue()
    }

    @Test
    fun `#23632 a pushed ring in a group conversation reaches the call screen as a group`() {
        val route = LaunchRouter.route(LaunchExtras(callId = "c-1", conversationId = "g-1", callerName = "Bob", isGroupConversation = true))!!

        assertThat(configOf(route).isGroupConversation).isTrue()
    }
}
