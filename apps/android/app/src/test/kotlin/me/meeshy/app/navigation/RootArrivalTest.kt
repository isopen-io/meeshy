package me.meeshy.app.navigation

import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.navigation.NavHostController
import androidx.navigation.NavType
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.rememberNavController
import androidx.navigation.navArgument
import androidx.test.core.app.ApplicationProvider
import com.google.common.truth.Truth.assertThat
import java.io.File
import me.meeshy.app.chat.ChatViewModel
import me.meeshy.sdk.chat.ChatRouterBus
import me.meeshy.sdk.conversation.ConversationOpener
import me.meeshy.sdk.conversation.ConversationOpenerStore
import me.meeshy.sdk.conversation.DirectConversationOpener
import me.meeshy.sdk.conversation.DirectConversationResolution
import me.meeshy.sdk.conversation.DirectConversationSource
import me.meeshy.sdk.model.ApiConversation
import me.meeshy.sdk.model.navigation.PresentedSurfaceKind
import me.meeshy.sdk.model.rootnav.RootIntent
import me.meeshy.sdk.net.NetworkResult
import me.meeshy.sdk.notification.ActiveConversationStore
import me.meeshy.ui.component.surface.DeclarePresentedSurface
import me.meeshy.ui.component.surface.LocalPresentedSurfaces
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** #26637 — ce que la racine reçoit (notification touchée, push retenu, lien) rejoint la conversation déjà ouverte. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class RootArrivalTest {

    @get:Rule
    val compose = createComposeRule()

    private val chats = ChatRouterBus()
    private var received by mutableStateOf<String?>(null)
    private lateinit var controller: NavHostController
    private lateinit var navigator: AppNavigator

    private fun root(arrivals: @Composable () -> Unit) {
        compose.setContent {
            controller = rememberNavController()
            navigator = remember(controller) {
                AppNavigator(controller, RouteTracker(), PresentedSurfaceRegistry(), NavigationRequests(), chats)
            }
            CompositionLocalProvider(LocalAppNavigator provides navigator, LocalPresentedSurfaces provides navigator.surfaces) {
                NavHost(controller, startDestination = Routes.CONVERSATIONS) {
                    composable(Routes.CONVERSATIONS) {}
                    composable(
                        Routes.CHAT,
                        arguments = listOf(
                            navArgument(ChatViewModel.CONVERSATION_ID_ARG) { type = NavType.StringType },
                            navArgument(ChatRouteArgs.HIGHLIGHT_MESSAGE_ID) { type = NavType.StringType; nullable = true; defaultValue = null },
                        ),
                    ) {}
                }
                arrivals()
            }
        }
        compose.waitForIdle()
    }

    private fun receive(route: String) {
        compose.runOnUiThread { received = route }
        compose.waitForIdle()
    }

    private fun openedConversations(): List<String> =
        controller.currentBackStack.value.mapNotNull { it.arguments?.getString(ChatViewModel.CONVERSATION_ID_ARG) }

    @Test
    fun `an address received by the root opens its conversation, and the next one of the same conversation lands in it`() {
        root { LaunchRouteEffect(received, isAuthenticated = true, navigator) { received = null } }

        receive(Routes.chat("a"))
        assertThat(received).isNull()
        val opened = controller.currentBackStackEntry?.id
        receive(Routes.chat("a", "m1"))

        assertThat(received).isNull()
        assertThat(openedConversations()).containsExactly("a")
        assertThat(controller.currentBackStackEntry?.id).isEqualTo(opened)
        assertThat(chats.consume("a").highlightMessageId).isEqualTo("m1")
    }

    @Test
    fun `an address waits for the session, and is followed once it opens`() {
        var signedIn by mutableStateOf(false)
        root { LaunchRouteEffect(received, signedIn, navigator) { received = null } }

        receive(Routes.chat("a"))
        assertThat(openedConversations()).isEmpty()
        assertThat(received).isNotNull()
        compose.runOnUiThread { signedIn = true }
        compose.waitForIdle()

        assertThat(openedConversations()).containsExactly("a")
        assertThat(received).isNull()
    }

    @Test
    fun `a conversation asked of the root while it is open is rejoined on its message`() {
        val router = RootIntentRouter()
        val overlay = RootIntentOverlay(
            router = router,
            opener = ConversationOpenerHost(ConversationOpener(Known, {})) { "" },
            directOpener = DirectConversationOpener(NoDirect),
            activeConversationStore = ActiveConversationStore(),
            appContext = ApplicationProvider.getApplicationContext(),
        )
        root { overlay.Arrivals(controller, sessionIsOpen = true) }

        compose.runOnUiThread { router.submit(RootIntent.OpenConversation("a")) }
        compose.waitForIdle()
        val opened = controller.currentBackStackEntry?.id
        assertThat(openedConversations()).containsExactly("a")
        compose.runOnUiThread { router.submit(RootIntent.OpenConversation("a", "m1")) }
        compose.waitForIdle()

        assertThat(openedConversations()).containsExactly("a")
        assertThat(controller.currentBackStackEntry?.id).isEqualTo(opened)
        assertThat(chats.consume("a").highlightMessageId).isEqualTo("m1")
    }

    @Test
    fun `a sheet over the open conversation leaves when that conversation is received again, message or not`() {
        var sheet by mutableStateOf(false)
        root {
            if (sheet) DeclarePresentedSurface(PresentedSurfaceKind.SHEET) { sheet = false }
            LaunchRouteEffect(received, isAuthenticated = true, navigator) { received = null }
        }
        receive(Routes.chat("a"))

        listOf(Routes.chat("a"), Routes.chat("a", "m1")).forEach { address ->
            compose.runOnUiThread { sheet = true }
            compose.waitForIdle()
            receive(address)

            assertThat(sheet).isFalse()
            assertThat(openedConversations()).containsExactly("a")
        }
        assertThat(chats.consume("a").highlightMessageId).isEqualTo("m1")
    }

    /** Les témoins ci-dessus jouent l'effet : celui-ci dit que la racine n'a pas d'autre façon de suivre l'adresse reçue. */
    @Test
    fun `the root follows the address it receives through this effect only`() {
        val root = File("src/main/kotlin/me/meeshy/app/navigation/MeeshyApp.kt").readLines().map(String::trim)

        assertThat(root.filter { Regex("""\blaunchRoute\b""").containsMatchIn(it) }).containsExactly(
            "launchRoute: String? = null,",
            "LaunchRouteEffect(launchRoute, authState.isAuthenticated, navigator, onLaunchRouteConsumed)",
        ).inOrder()
    }

    /** Une conversation déjà dans le cache de l'appareil : l'ouverture n'attend aucun réseau. */
    private object Known : ConversationOpenerStore {
        override suspend fun cached(id: String): ApiConversation = ApiConversation(id = id)
        override suspend fun fetch(id: String): NetworkResult<ApiConversation> = NetworkResult.Success(ApiConversation(id = id))
        override suspend fun remember(conversation: ApiConversation) = Unit
    }

    private object NoDirect : DirectConversationSource {
        override suspend fun cachedDirectWith(userId: String): ApiConversation? = null
        override suspend fun directConversationWith(userId: String): DirectConversationResolution = error("aucun direct n'est demandé ici")
    }
}
