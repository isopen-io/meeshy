package me.meeshy.app.navigation

import android.net.Uri
import android.os.Bundle
import com.google.common.truth.Truth.assertThat
import me.meeshy.app.calls.CallConfig
import me.meeshy.sdk.model.call.WaitingCall
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/**
 * #23709 — le nom du groupe que la sonnerie sert voyage jusqu'à l'écran entrant, par le socket comme par la route
 * rouverte depuis la pilule. Une sonnerie sans titre, ou d'un tête-à-tête, garde exactement la route d'avant.
 */
@RunWith(RobolectricTestRunner::class)
class CallRouteGroupTitleTest {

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
            groupTitle = uri.getQueryParameter(CallRoute.GROUP_TITLE_ARG),
        )
    }

    private val groupRing = WaitingCall(
        callId = "c-1",
        callerId = "u-alice",
        callerName = "Alice",
        isVideo = false,
        conversationId = "g-1",
        isGroupConversation = true,
        groupTitle = "Design & Co / Team",
    )

    @Test
    fun `#23709 a socket ring in a group carries its served title to the incoming screen`() {
        val route = LaunchRouter.routeIncomingSocketOffer(groupRing, currentRoute = Routes.CONVERSATIONS)!!

        assertThat(configOf(route).groupTitle).isEqualTo("Design & Co / Team")
        assertThat(configOf(route).peerName).isEqualTo("Alice")
    }

    @Test
    fun `#23709 a ring without a title routes exactly as before`() {
        val before = LaunchRouter.routeIncomingSocketOffer(groupRing.copy(groupTitle = null), currentRoute = Routes.CONVERSATIONS)

        assertThat(before).isEqualTo(
            CallRoute.incoming("c-1", "g-1", "Alice", isVideo = false, callerId = "u-alice", isGroupConversation = true),
        )
        assertThat(before).doesNotContain(CallRoute.GROUP_TITLE_ARG)
        assertThat(CallRoute.incoming("c-1", "g-1", "Alice", isVideo = false, isGroupConversation = true, groupTitle = "  "))
            .isEqualTo(CallRoute.incoming("c-1", "g-1", "Alice", isVideo = false, isGroupConversation = true))
    }

    @Test
    fun `#23709 a one-to-one route never carries a title`() {
        val direct = CallRoute.incoming("c-1", "d-1", "Alice", isVideo = false, groupTitle = "Alice")

        assertThat(direct).isEqualTo(CallRoute.incoming("c-1", "d-1", "Alice", isVideo = false))
        assertThat(configOf(direct).groupTitle).isNull()
    }

    @Test
    fun `#23709 re-opening a ringing group call from the pill keeps its title`() {
        val ringing = CallConfig(
            "u-alice", "Alice", isVideo = false, isOutgoing = false,
            conversationId = "g-1", callId = "c-1", isGroupConversation = true, groupTitle = "Design Team",
        )

        assertThat(configOf(CallRoute.reopen(ringing))).isEqualTo(ringing)
    }

    @Test
    fun `#23709 the call screen reads the title of its navigation entry, and its absence as before`() {
        val arguments = Bundle().apply {
            putString(CallRoute.PEER_NAME_ARG, "Alice")
            putString(CallRoute.CALL_ID_ARG, "c-1")
            putBoolean(CallRoute.INCOMING_ARG, true)
            putBoolean(CallRoute.GROUP_ARG, true)
        }
        val before = CallRoute.config(arguments)
        val titled = CallRoute.config(Bundle(arguments).apply { putString(CallRoute.GROUP_TITLE_ARG, "Design%20Team") })

        assertThat(before.groupTitle).isNull()
        assertThat(titled).isEqualTo(before.copy(groupTitle = "Design Team"))
        assertThat(CallRoute.PATTERN).contains("${CallRoute.GROUP_TITLE_ARG}={${CallRoute.GROUP_TITLE_ARG}}")
    }
}
