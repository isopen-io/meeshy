package me.meeshy.app.navigation

import android.net.Uri
import android.os.Bundle
import com.google.common.truth.Truth.assertThat
import me.meeshy.app.calls.CallConfig
import me.meeshy.app.chat.ChatCallRequest
import me.meeshy.app.chat.ChatRejoinRequest
import me.meeshy.sdk.model.call.CallHistoryPeer
import me.meeshy.sdk.model.call.CallRecord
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

    @Test
    fun `#23632 a call placed from a group chat routes the call screen as a group, a one-to-one chat does not`() {
        val group = CallRoute.forChat("g-1", ChatCallRequest(peerName = "Design", isVideo = true, isGroupConversation = true))
        val direct = CallRoute.forChat("d-1", ChatCallRequest(peerName = "Ada", isVideo = false, isGroupConversation = false))

        assertThat(configOf(group).isGroupConversation).isTrue()
        assertThat(configOf(group).conversationId).isEqualTo("g-1")
        assertThat(configOf(group).peerName).isEqualTo("Design")
        assertThat(configOf(group).isVideo).isTrue()
        assertThat(direct).isEqualTo(CallRoute.path("d-1", "Ada", isVideo = false))
    }

    /** Les arguments tels que la `NavHost` les remet à l'écran d'appel : chaînes DÉJÀ décodées (#23799), booléens typés. */
    private fun navigationArguments(group: Boolean?) = Bundle().apply {
        putString(CallRoute.CONVERSATION_ID_ARG, "g/1")
        putString(CallRoute.PEER_NAME_ARG, "Ada")
        putBoolean(CallRoute.VIDEO_ARG, true)
        putString(CallRoute.CALL_ID_ARG, "c-1")
        putBoolean(CallRoute.INCOMING_ARG, true)
        putString(CallRoute.PEER_ID_ARG, "u-ada")
        group?.let { putBoolean(CallRoute.GROUP_ARG, it) }
    }

    @Test
    fun `#23632 the call screen reads the group argument of its navigation entry`() {
        val config = CallRoute.config(navigationArguments(group = true))

        assertThat(config).isEqualTo(
            CallConfig("u-ada", "Ada", isVideo = true, isOutgoing = false, conversationId = "g/1", callId = "c-1", isGroupConversation = true),
        )
    }

    @Test
    fun `#23632 a navigation entry without the group argument, or without arguments, declares no group`() {
        assertThat(CallRoute.config(navigationArguments(group = null)).isGroupConversation).isFalse()
        assertThat(CallRoute.config(navigationArguments(group = false)).isGroupConversation).isFalse()
        assertThat(CallRoute.config(null as Bundle?)).isEqualTo(CallRoute.config(conversationId = null, peerName = null, isVideo = null))
    }

    private fun journalRecord(conversationType: String) = CallRecord(
        callId = "c-1", conversationId = "conv-1", conversationType = conversationType, conversationTitle = "Design",
        mode = "p2p", status = "ended", direction = "missed", isVideo = false, startedAt = "2026-12-01T10:00:00Z",
        durationSec = 0, peer = CallHistoryPeer(userId = "u-ada", username = "ada", displayName = "Ada"),
    )

    /** La route telle que la `NavHost` la remet à l'écran d'appel : chaînes DÉJÀ décodées (#23799), booléens typés. */
    private fun navigationArgumentsOf(route: String): Bundle {
        val uri = Uri.parse(route)
        return Bundle().apply {
            uri.getQueryParameter(CallRoute.CONVERSATION_ID_ARG)?.let { putString(CallRoute.CONVERSATION_ID_ARG, it) }
            uri.getQueryParameter(CallRoute.PEER_NAME_ARG)?.let { putString(CallRoute.PEER_NAME_ARG, it) }
            uri.getQueryParameter(CallRoute.VIDEO_ARG)?.let { putBoolean(CallRoute.VIDEO_ARG, it.toBoolean()) }
            uri.getQueryParameter(CallRoute.GROUP_ARG)?.let { putBoolean(CallRoute.GROUP_ARG, it.toBoolean()) }
        }
    }

    @Test
    fun `#23708 a call-back from the journal of a group conversation routes the call screen as a group`() {
        listOf("group", "public", "global", "community").forEach { type ->
            val route = CallRoute.redial(journalRecord(type), isVideo = true)

            assertThat(route).contains("&${CallRoute.GROUP_ARG}=true")
            assertThat(configOf(route).isGroupConversation).isTrue()
            assertThat(configOf(route).isOutgoing).isTrue()
            assertThat(configOf(route).conversationId).isEqualTo("conv-1")
        }
    }

    @Test
    fun `#23708 the call screen reads a group call-back from its navigation entry, so the mesh knows it at bind`() {
        val config = CallRoute.config(navigationArgumentsOf(CallRoute.redial(journalRecord("group"))))

        assertThat(config).isEqualTo(
            CallConfig("", "Ada", isVideo = false, isOutgoing = true, conversationId = "conv-1", isGroupConversation = true),
        )
    }

    @Test
    fun `#23708 a call-back from a one-to-one or an untyped record is exactly the route it always was`() {
        listOf("direct", "dm", "DIRECT", "", "   ").forEach { type ->
            val route = CallRoute.redial(journalRecord(type))

            assertThat(route).isEqualTo("call?conversationId=conv-1&peerName=Ada&video=false")
            assertThat(configOf(route).isGroupConversation).isFalse()
        }
    }

    @Test
    fun `#23745 rejoining a live call from a group chat routes the call screen as a group, answered at once`() {
        val route = CallRoute.rejoinFromChat(
            "g-1",
            ChatRejoinRequest(callId = "call-7", call = ChatCallRequest(peerName = "Design", isVideo = true, isGroupConversation = true)),
        )

        assertThat(route).contains("&${CallRoute.GROUP_ARG}=true")
        assertThat(route).contains("&${CallRoute.ANSWER_ARG}=true")
        assertThat(configOf(route)).isEqualTo(
            CallConfig("", "Design", isVideo = true, isOutgoing = false, conversationId = "g-1", callId = "call-7", isGroupConversation = true),
        )
    }

    @Test
    fun `#23745 rejoining a live call from a one-to-one chat is exactly the route it always was`() {
        val route = CallRoute.rejoinFromChat(
            "d-1",
            ChatRejoinRequest(callId = "call-7", call = ChatCallRequest(peerName = "Ada", isVideo = false, isGroupConversation = false)),
        )

        assertThat(route).isEqualTo(CallRoute.incoming("call-7", "d-1", "Ada", isVideo = false, autoAnswer = true))
        assertThat(configOf(route).isGroupConversation).isFalse()
    }
}
