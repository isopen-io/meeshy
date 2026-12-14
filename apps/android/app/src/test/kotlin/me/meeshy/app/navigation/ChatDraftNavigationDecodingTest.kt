package me.meeshy.app.navigation

import android.net.Uri
import androidx.lifecycle.ViewModelStore
import androidx.navigation.NavHostController
import androidx.navigation.compose.ComposeNavigator
import androidx.navigation.compose.composable
import androidx.navigation.createGraph
import com.google.common.truth.Truth.assertThat
import io.mockk.mockk
import kotlinx.coroutines.test.runTest
import me.meeshy.app.calls.CallStatus
import me.meeshy.app.chat.ChatViewModel
import me.meeshy.app.widget.QuickReplyDeepLink
import me.meeshy.sdk.model.AssistantDeepLink
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment

/**
 * #23906 — la `NavHost` décode déjà le `?draft=` de [Routes.CONVERSATION_DRAFT_DEEP_LINK] : la destination du fil
 * reçoit le brouillon tel que l'utilisateur l'a écrit, et chacun de ses producteurs l'encode UNE fois. Prouvé sur une
 * navigation RÉELLE vers la destination réelle ([chatDestination]) : « 50%41 » reste « 50%41 », « a+b » reste « a+b ».
 */
@RunWith(RobolectricTestRunner::class)
class ChatDraftNavigationDecodingTest {

    private val drafts = listOf(
        "50%41",
        "100% ready",
        "a+b",
        "&x=1",
        "Call me back",
        "Rendez-vous ? #salle 3 / 4",
        "On y va 🎉👍",
        "مرحبا بك",
        "שלום עולם",
        "Promo %41 & co + a=b / c 🎉 مرحبا שלום %2F%",
    )

    private fun startedNavigation(): NavHostController {
        val nav = NavHostController(RuntimeEnvironment.getApplication())
        nav.navigatorProvider.addNavigator(ComposeNavigator())
        nav.setViewModelStore(ViewModelStore())
        nav.graph = nav.createGraph(startDestination = Routes.CONVERSATIONS) {
            composable(Routes.CONVERSATIONS) {}
            chatDestination(nav, CallStatus.IDLE)
        }
        return nav
    }

    private fun dispatcher(): DeepLinkDispatcher = DeepLinkDispatcher(
        context = RuntimeEnvironment.getApplication(),
        surfaces = PresentedSurfaceRegistry(),
        opener = mockk(relaxed = true),
        trackedLinks = mockk(relaxed = true),
        referrals = mockk(relaxed = true),
        listEntries = mockk(relaxed = true),
        conversations = mockk(relaxed = true),
    )

    private fun NavHostController.servedDraft(): String? =
        currentBackStackEntry?.arguments?.getString(ChatViewModel.DRAFT_ARG)

    private fun NavHostController.servedConversation(): String? =
        currentBackStackEntry?.arguments?.getString(ChatViewModel.CONVERSATION_ID_ARG)

    @Test
    fun `#23906 a quick reply chip delivers its draft intact to the conversation`() {
        drafts.forEach { draft ->
            val nav = startedNavigation()
            nav.navigate(Uri.parse(QuickReplyDeepLink.uri("c1", draft)))

            assertThat(nav.servedConversation()).isEqualTo("c1")
            assertThat(nav.servedDraft()).isEqualTo(draft)
        }
    }

    @Test
    fun `#23906 a shared draft dispatched by the root reaches the conversation intact`() = runTest {
        drafts.forEach { draft ->
            val nav = startedNavigation()
            dispatcher().perform(DeepLinkAction.OpenDraft("c1", draft), nav)

            assertThat(nav.servedConversation()).isEqualTo("c1")
            assertThat(nav.servedDraft()).isEqualTo(draft)
        }
    }

    @Test
    fun `#23906 a send shortcut keeps its message intact from the link to the conversation`() = runTest {
        drafts.forEach { draft ->
            val nav = startedNavigation()
            dispatcher().dispatch(checkNotNull(AssistantDeepLink.send("c1", draft)), nav)

            assertThat(nav.servedConversation()).isEqualTo("c1")
            assertThat(nav.servedDraft()).isEqualTo(draft)
        }
    }
}
