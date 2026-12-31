package me.meeshy.app.navigation

import androidx.lifecycle.ViewModelStore
import androidx.navigation.NavController
import androidx.navigation.NavHostController
import androidx.navigation.NavType
import androidx.navigation.compose.ComposeNavigator
import androidx.navigation.compose.DialogNavigator
import androidx.navigation.compose.composable
import androidx.navigation.createGraph
import androidx.navigation.navArgument
import com.google.common.truth.Truth.assertThat
import me.meeshy.app.auth.GuestJoinViewModel
import me.meeshy.app.chat.ChatViewModel
import me.meeshy.app.navigation.graph.CommunityRoutes
import me.meeshy.app.navigation.graph.leaveCallFor
import me.meeshy.sdk.chat.ChatRouterBus
import me.meeshy.sdk.model.navigation.ChatRouterRequests
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment

/** #18365 — un double toucher n'empile qu'un écran, un double retour n'en dépile qu'un. */
@RunWith(RobolectricTestRunner::class)
class StackGuardTest {

    private fun controller(): NavHostController = NavHostController(RuntimeEnvironment.getApplication()).apply {
        navigatorProvider.addNavigator(ComposeNavigator())
        navigatorProvider.addNavigator(DialogNavigator())
        setViewModelStore(ViewModelStore())
        val nav = this
        graph = createGraph(startDestination = Routes.CONVERSATIONS) {
            composable(Routes.CONVERSATIONS) {}
            composable(Routes.SETTINGS) {}
            composable(SETTINGS_PAGE) {}
            composable(CommunityRoutes.LIST) {}
            composable(CHANNEL) {}
            composable(Routes.LOGIN) {}
            composable(Routes.GUEST_JOIN, listOf(navArgument(GuestJoinViewModel.IDENTIFIER_ARG) { type = NavType.StringType })) {}
            composable(Routes.PROFILE_USER, listOf(navArgument(USER_ARG) { type = NavType.StringType })) {}
            composable(
                Routes.CHAT,
                listOf(
                    navArgument(ChatViewModel.CONVERSATION_ID_ARG) { type = NavType.StringType },
                    navArgument(ChatRouteArgs.HIGHLIGHT_MESSAGE_ID) { type = NavType.StringType; nullable = true; defaultValue = null },
                ),
            ) {}
            composable(CallRoute.PATTERN, CallRoute.navArguments) {}
            sheetComposable(SHEET, nav) { _, _ -> }
        }
    }

    private fun NavHostController.top() = checkNotNull(currentBackStackEntry)

    private fun NavHostController.routes() = currentBackStack.value.mapNotNull { it.destination.route }.filter { it != graph.route }

    private val chats = ChatRouterBus()

    private fun NavHostController.navigator(): AppNavigator {
        val tracker = RouteTracker()
        addOnDestinationChangedListener(
            NavController.OnDestinationChangedListener { controller, destination, arguments ->
                val entryId = controller.currentBackStackEntry?.id ?: destination.id.toString()
                tracker.onDestinationChanged(entryId, destination.route) { name -> arguments?.getString(name) }
            },
        )
        return AppNavigator(this, tracker, PresentedSurfaceRegistry(), NavigationRequests(), chats)
    }

    @Test
    fun `two pushes from the same screen stack one screen`() {
        val nav = controller()
        val list = nav.top()

        nav.pushFrom(list, Routes.SETTINGS)
        nav.pushFrom(list, Routes.SETTINGS)

        assertThat(nav.routes()).containsExactly(Routes.CONVERSATIONS, Routes.SETTINGS).inOrder()
    }

    @Test
    fun `a push from the screen under an open sheet is ignored`() {
        val nav = controller()
        val list = nav.top()
        nav.navigate(SHEET)

        nav.pushFrom(list, Routes.SETTINGS)

        assertThat(nav.routes()).containsExactly(Routes.CONVERSATIONS, SHEET).inOrder()
    }

    @Test
    fun `a profile opened from another profile stacks over it`() {
        val nav = controller()
        nav.navigate(Routes.profile("a"))
        val profileA = nav.top()

        nav.pushFrom(profileA, Routes.profile("b"))

        assertThat(nav.top().arguments?.getString(USER_ARG)).isEqualTo("b")
        assertThat(nav.previousBackStackEntry?.arguments?.getString(USER_ARG)).isEqualTo("a")
    }

    @Test
    fun `two pops from the same screen leave the screen under it in place`() {
        val nav = controller()
        nav.navigate(Routes.SETTINGS)
        nav.navigate(SETTINGS_PAGE)
        val page = nav.top()

        nav.popFrom(page)
        nav.popFrom(page)

        assertThat(nav.routes()).containsExactly(Routes.CONVERSATIONS, Routes.SETTINGS).inOrder()
    }

    @Test
    fun `leaving a community reached without its list comes back to the conversations`() {
        val nav = controller()
        nav.navigate(Routes.SETTINGS)
        nav.navigate(CHANNEL)

        nav.popToOrRoot(nav.top(), CommunityRoutes.LIST)

        assertThat(nav.routes()).containsExactly(Routes.CONVERSATIONS)
    }

    @Test
    fun `leaving a community from a screen no longer on top changes nothing`() {
        val nav = controller()
        nav.navigate(CHANNEL)
        val channel = nav.top()
        nav.navigate(SHEET)

        nav.popToOrRoot(channel, CommunityRoutes.LIST)

        assertThat(nav.routes()).containsExactly(Routes.CONVERSATIONS, CHANNEL, SHEET).inOrder()
    }

    @Test
    fun `a guest join replaced by the login keeps a single login`() {
        val nav = controller()
        nav.navigate(Routes.LOGIN)
        nav.navigate(Routes.guestJoin("abc"))

        nav.pushFrom(nav.top(), Routes.LOGIN) {
            popUpTo(Routes.GUEST_JOIN) { inclusive = true }
            launchSingleTop = true
        }

        assertThat(nav.routes().count { it == Routes.LOGIN }).isEqualTo(1)
        assertThat(nav.routes()).doesNotContain(Routes.GUEST_JOIN)
    }

    @Test
    fun `a hub reached from a screen already above it pops back to it`() {
        val nav = controller()
        val navigator = nav.navigator()
        nav.navigate(Routes.SETTINGS)
        nav.navigate(SETTINGS_PAGE)

        navigator.navigateFrom(nav.top(), Routes.SETTINGS)

        assertThat(nav.routes()).containsExactly(Routes.CONVERSATIONS, Routes.SETTINGS).inOrder()
    }

    @Test
    fun `a navigation from a screen no longer on top is ignored by the router`() {
        val nav = controller()
        val navigator = nav.navigator()
        val list = nav.top()
        nav.navigate(SHEET)

        navigator.navigateFrom(list, Routes.SETTINGS)
        navigator.openConversationFrom(list, "b")

        assertThat(nav.routes()).containsExactly(Routes.CONVERSATIONS, SHEET).inOrder()
    }

    @Test
    fun `a conversation opened from another conversation stacks over it`() {
        val nav = controller()
        val navigator = nav.navigator()
        navigator.openConversation("a")

        navigator.openConversation("b")

        assertThat(nav.routes()).containsExactly(Routes.CONVERSATIONS, Routes.CHAT, Routes.CHAT).inOrder()
        assertThat(nav.top().arguments?.getString(ChatViewModel.CONVERSATION_ID_ARG)).isEqualTo("b")
        assertThat(nav.previousBackStackEntry?.arguments?.getString(ChatViewModel.CONVERSATION_ID_ARG)).isEqualTo("a")
    }

    private fun NavHostController.chat() = top().arguments?.getString(ChatViewModel.CONVERSATION_ID_ARG)

    /** #26637 — la conversation visée est déjà à l'écran : pas de seconde copie, et « retour » ramène à la liste. */
    @Test
    fun `a touched notification lands on its message in the conversation already on screen`() {
        listOf(null, "m0", "m1").forEach { openedOn ->
            val nav = controller()
            val navigator = nav.navigator()
            navigator.openConversation("a", openedOn)

            navigator.follow(Routes.chat("a", "m1"))

            assertThat(nav.routes()).containsExactly(Routes.CONVERSATIONS, Routes.CHAT).inOrder()
            assertThat(chats.consume("a").highlightMessageId).isEqualTo("m1")
            navigator.pop()
            assertThat(nav.routes()).containsExactly(Routes.CONVERSATIONS)
        }
    }

    /** #26637 — la conversation visée est sous un autre écran : comme « Voir dans la conversation », on y revient. */
    @Test
    fun `a conversation under another screen is returned to, by a notification as from the kernel`() {
        val arrivals: List<AppNavigator.() -> Unit> = listOf({ follow(Routes.chat("a", "m1")) }, { openConversation("a", "m1") })
        arrivals.forEach { arrive ->
            val nav = controller()
            val navigator = nav.navigator()
            navigator.openConversation("a", "m0")
            val opened = nav.top().id
            navigator.openConversation("b")
            navigator.navigate(Routes.SETTINGS)

            navigator.arrive()

            assertThat(nav.routes()).containsExactly(Routes.CONVERSATIONS, Routes.CHAT).inOrder()
            assertThat(nav.top().id).isEqualTo(opened)
            assertThat(nav.chat()).isEqualTo("a")
            assertThat(chats.consume("a").highlightMessageId).isEqualTo("m1")
            assertThat(navigator.takeRejoined()).isTrue()
            assertThat(navigator.takeRejoined()).isFalse()
        }
    }

    @Test
    fun `a touched notification of another conversation opens it on its message`() {
        val nav = controller()
        val navigator = nav.navigator()
        navigator.openConversation("a")

        navigator.follow(Routes.chat("b", "m1"))

        assertThat(nav.chat()).isEqualTo("b")
        assertThat(nav.top().arguments?.getString(ChatRouteArgs.HIGHLIGHT_MESSAGE_ID)).isEqualTo("m1")
        assertThat(chats.state.value).isEqualTo(ChatRouterRequests())
    }

    @Test
    fun `a conversation route gives back the conversation and the message it names`() {
        listOf(ChatRouteArgs.Target("a", null), ChatRouteArgs.Target("a", "m1"), ChatRouteArgs.Target("a", "m/1?&=é")).forEach { target ->
            assertThat(ChatRouteArgs.target(ChatRouteArgs.route(target.conversationId, target.messageId))).isEqualTo(target)
        }
        listOf(Routes.CONVERSATIONS, "chat/", "chat/a/members", "chatter/a").forEach { route ->
            assertThat(ChatRouteArgs.target(route)).isNull()
        }
    }

    @Test
    fun `a notification that names no conversation keeps its own screen`() {
        val nav = controller()
        val navigator = nav.navigator()

        navigator.follow(Routes.SETTINGS)
        navigator.follow(Routes.SETTINGS)

        assertThat(nav.routes()).containsExactly(Routes.CONVERSATIONS, Routes.SETTINGS).inOrder()
    }

    /** Un lien, un widget ou la carte de lecture remplace la pile, sauf pour la conversation déjà ouverte. */
    @Test
    fun `an opening that replaces the stack leaves the open conversation in place`() {
        val nav = controller()
        val navigator = nav.navigator()
        val replaced = mutableListOf<String>()
        navigator.openConversation("a")

        navigator.openConversation("a", "m1", replaced::add)
        navigator.openConversation("b", "m2", replaced::add)

        assertThat(nav.routes()).containsExactly(Routes.CONVERSATIONS, Routes.CHAT).inOrder()
        assertThat(chats.consume("a").highlightMessageId).isEqualTo("m1")
        assertThat(replaced).containsExactly(Routes.chat("b", "m2"))
    }

    /** #26637 — « Conversation » depuis un appel : celle d'en dessous garde son sujet. */
    @Test
    fun `the conversation of a call is rejoined under it, and another one opens over the first`() {
        listOf("a" to listOf(Routes.CONVERSATIONS, Routes.CHAT), "b" to listOf(Routes.CONVERSATIONS, Routes.CHAT, Routes.CHAT)).forEach { (called, stack) ->
            val nav = controller()
            val navigator = nav.navigator()
            navigator.openConversation("a")
            nav.navigate(CallRoute.path(called, "Ann", isVideo = false))

            nav.leaveCallFor(nav.top(), called, navigator)

            assertThat(nav.routes()).containsExactlyElementsIn(stack).inOrder()
            assertThat(nav.chat()).isEqualTo(called)
        }
    }

    @Test
    fun `a call that knows no conversation gives the list back`() {
        val nav = controller()
        nav.navigate(CallRoute.path("", "Ann", isVideo = false))

        nav.leaveCallFor(nav.top(), "", nav.navigator())

        assertThat(nav.routes()).containsExactly(Routes.CONVERSATIONS)
    }

    /** #26055 — « Voir dans la conversation » depuis la conversation elle-même : l'écran ouvert rejoint le message. */
    @Test
    fun `a message of the open conversation is reached in place, even the one it was opened on`() {
        listOf(null, "m1").forEach { openedOn ->
            val nav = controller()
            val navigator = nav.navigator()
            navigator.openConversation("a", openedOn)

            navigator.openConversation("a", "m1")

            assertThat(nav.routes()).containsExactly(Routes.CONVERSATIONS, Routes.CHAT).inOrder()
            assertThat(chats.consume("a").highlightMessageId).isEqualTo("m1")
        }
    }

    @Test
    fun `a message of another conversation opens it, and asks nothing of the open one`() {
        val nav = controller()
        val navigator = nav.navigator()
        navigator.openConversation("a")

        navigator.openConversation("b", "m1")

        assertThat(nav.top().arguments?.getString(ChatRouteArgs.HIGHLIGHT_MESSAGE_ID)).isEqualTo("m1")
        assertThat(chats.state.value).isEqualTo(ChatRouterRequests())
    }

    @Test
    fun `a conversation touched twice from the same screen opens once`() {
        val nav = controller()
        val navigator = nav.navigator()
        val list = nav.top()

        navigator.openConversationFrom(list, "a")
        navigator.openConversationFrom(list, "a")

        assertThat(nav.routes()).containsExactly(Routes.CONVERSATIONS, Routes.CHAT).inOrder()
    }

    @Test
    fun `an event-driven navigation lands even when a sheet sits on top`() {
        val nav = controller()
        nav.navigate(SHEET)

        nav.navigateSingleTop(Routes.SETTINGS)
        nav.navigateSingleTop(Routes.SETTINGS)

        assertThat(nav.routes().last()).isEqualTo(Routes.SETTINGS)
        assertThat(nav.routes().count { it == Routes.SETTINGS }).isEqualTo(1)
    }

    @Test
    fun `an event-driven conversation opened over another stacks over it`() {
        val nav = controller()
        nav.navigateSingleTop(Routes.chat("a"))

        nav.navigateSingleTop(Routes.chat("b"))
        nav.navigateSingleTop(Routes.chat("b"))

        assertThat(nav.routes()).containsExactly(Routes.CONVERSATIONS, Routes.CHAT, Routes.CHAT).inOrder()
        assertThat(nav.top().arguments?.getString(ChatViewModel.CONVERSATION_ID_ARG)).isEqualTo("b")
    }

    private companion object {
        const val SETTINGS_PAGE = "settings/privacy"
        const val CHANNEL = "communities/{communityId}/channel"
        const val SHEET = "sheet"
        const val USER_ARG = "userId"
    }
}
