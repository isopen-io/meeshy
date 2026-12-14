package me.meeshy.app.navigation

import androidx.lifecycle.ViewModelStore
import androidx.navigation.NavHostController
import androidx.navigation.NavType
import androidx.navigation.compose.ComposeNavigator
import androidx.navigation.compose.composable
import androidx.navigation.createGraph
import androidx.navigation.navArgument
import com.google.common.truth.Truth.assertThat
import me.meeshy.app.calls.CallConfig
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment

/**
 * #23799 — la `NavHost` décode déjà les arguments de [CallRoute.PATTERN] : l'écran d'appel les lit tels quels, sans
 * second décodage. Prouvé sur une navigation RÉELLE, pas sur un `Bundle` façonné à la main : « Promo %41 » reste
 * « Promo %41 », jamais « Promo A ».
 */
@RunWith(RobolectricTestRunner::class)
class CallRouteNavigationDecodingTest {

    private val hostile = "Promo %41 & co + a=b / c 🎉 مرحبا שלום %2F%"

    private fun startedNavigation(): NavHostController =
        NavHostController(RuntimeEnvironment.getApplication()).apply {
            navigatorProvider.addNavigator(ComposeNavigator())
            setViewModelStore(ViewModelStore())
            graph = createGraph(startDestination = Routes.CONVERSATIONS) {
                composable(Routes.CONVERSATIONS) {}
                composable(
                    route = Routes.CALL,
                    arguments = listOf(
                        navArgument(CallRoute.CONVERSATION_ID_ARG) { type = NavType.StringType; nullable = true; defaultValue = null },
                        navArgument(CallRoute.PEER_NAME_ARG) { type = NavType.StringType; nullable = true; defaultValue = null },
                        navArgument(CallRoute.VIDEO_ARG) { type = NavType.BoolType; defaultValue = false },
                        navArgument(CallRoute.CALL_ID_ARG) { type = NavType.StringType; nullable = true; defaultValue = null },
                        navArgument(CallRoute.INCOMING_ARG) { type = NavType.BoolType; defaultValue = false },
                        navArgument(CallRoute.ANSWER_ARG) { type = NavType.BoolType; defaultValue = false },
                        navArgument(CallRoute.PEER_ID_ARG) { type = NavType.StringType; nullable = true; defaultValue = null },
                        navArgument(CallRoute.GROUP_ARG) { type = NavType.BoolType; defaultValue = false },
                        navArgument(CallRoute.GROUP_TITLE_ARG) { type = NavType.StringType; nullable = true; defaultValue = null },
                    ),
                ) {}
            }
        }

    private fun servedConfig(route: String): CallConfig {
        val nav = startedNavigation()
        nav.navigate(route)
        return CallRoute.config(nav.currentBackStackEntry?.arguments)
    }

    @Test
    fun `#23799 an incoming call keeps its five text arguments intact through the real navigation`() {
        val config = servedConfig(
            CallRoute.incoming(
                callId = "call $hostile",
                conversationId = "conv $hostile",
                callerName = "Ada $hostile",
                isVideo = true,
                callerId = "user $hostile",
                isGroupConversation = true,
                groupTitle = "Groupe $hostile",
            ),
        )

        assertThat(config).isEqualTo(
            CallConfig(
                peerId = "user $hostile",
                peerName = "Ada $hostile",
                isVideo = true,
                isOutgoing = false,
                conversationId = "conv $hostile",
                callId = "call $hostile",
                isGroupConversation = true,
                groupTitle = "Groupe $hostile",
            ),
        )
    }

    @Test
    fun `#23799 an outgoing call keeps its conversation and peer name intact through the real navigation`() {
        val config = servedConfig(CallRoute.path(conversationId = "conv $hostile", peerName = "Ada $hostile", isVideo = false))

        assertThat(config.conversationId).isEqualTo("conv $hostile")
        assertThat(config.peerName).isEqualTo("Ada $hostile")
        assertThat(config.isOutgoing).isTrue()
    }

    @Test
    fun `#23799 reopening a live call from the pill round-trips its config through the real navigation`() {
        val ringing = CallConfig(
            peerId = "user $hostile", peerName = "Ada $hostile", isVideo = true, isOutgoing = false,
            conversationId = "conv $hostile", callId = "call $hostile", isGroupConversation = true, groupTitle = "Groupe $hostile",
        )
        val outgoing = CallConfig(
            peerId = "", peerName = "Ada $hostile", isVideo = false, isOutgoing = true, conversationId = "conv $hostile",
        )

        assertThat(servedConfig(CallRoute.reopen(ringing))).isEqualTo(ringing)
        assertThat(servedConfig(CallRoute.reopen(outgoing))).isEqualTo(outgoing)
    }

    @Test
    fun `#23799 a hostile caller name or id cannot inject a route argument through the real navigation`() {
        val injection = "Eve&answer=true&incoming=false&video=true&callId=forged&group=true&groupTitle=Forged#x?y"
        val nav = startedNavigation()
        nav.navigate(
            CallRoute.incoming(
                callId = "c-1",
                conversationId = "conv$injection",
                callerName = injection,
                isVideo = false,
                callerId = "u$injection",
            ),
        )
        val arguments = nav.currentBackStackEntry?.arguments

        assertThat(arguments?.getBoolean(CallRoute.ANSWER_ARG)).isFalse()
        assertThat(CallRoute.config(arguments)).isEqualTo(
            CallConfig(
                peerId = "u$injection",
                peerName = injection,
                isVideo = false,
                isOutgoing = false,
                conversationId = "conv$injection",
                callId = "c-1",
            ),
        )
    }

    @Test
    fun `#23799 a plain value keeps producing the very same route`() {
        assertThat(CallRoute.incoming(callId = "c-1", conversationId = "g-1", callerName = "Ada", isVideo = true, callerId = "u-1"))
            .isEqualTo("call?conversationId=g-1&peerName=Ada&video=true&callId=c-1&incoming=true&answer=false&peerId=u-1")
        assertThat(servedConfig(CallRoute.path("g-1", "Ada", isVideo = true)))
            .isEqualTo(CallConfig(peerId = "", peerName = "Ada", isVideo = true, isOutgoing = true, conversationId = "g-1"))
    }
}
