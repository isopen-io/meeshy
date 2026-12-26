package me.meeshy.app.chat

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.toList
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.chat.ChatRouterBus
import me.meeshy.sdk.conversation.LocalMessage
import me.meeshy.sdk.model.navigation.ReplyContextRequest
import org.junit.Test

class ChatRouterControllerTest {

    private class FakeHost(override val scope: CoroutineScope, override val conversationId: String = "c1") : ChatControllerHost {
        override val uiState: StateFlow<ChatUiState> = MutableStateFlow(ChatUiState(conversationId = conversationId))
        override val messages: StateFlow<List<LocalMessage>> = MutableStateFlow(emptyList())
        override fun reportError(message: String?) = Unit
    }

    private fun TestScope.controller(bus: ChatRouterBus) =
        ChatRouterController(bus).also { it.attach(FakeHost(backgroundScope)) }

    /** L'écran est visible : il collecte. */
    private fun ChatRouterController.shown(test: TestScope): List<ChatRouterEvent> = mutableListOf<ChatRouterEvent>().also { received ->
        test.backgroundScope.launch { events.toList(received) }
        test.runCurrent()
    }

    @Test
    fun `une demande posee avant l'ouverture est appliquee une fois`() = runTest {
        val bus = ChatRouterBus().apply { requestHighlight("m1", "c1"); requestSearch("c1") }
        val shown = controller(bus).shown(this)

        assertThat(shown).containsExactly(ChatRouterEvent.Highlight("m1"), ChatRouterEvent.OpenSearch).inOrder()
        assertThat(bus.consume("c1").isEmpty).isTrue()
    }

    @Test
    fun `une demande a chaud est appliquee sans reouvrir le fil`() = runTest {
        val bus = ChatRouterBus()
        val shown = controller(bus).shown(this)

        repeat(2) {
            bus.requestHighlight("m9", "c1")
            runCurrent()
        }

        assertThat(shown).containsExactly(ChatRouterEvent.Highlight("m9"), ChatRouterEvent.Highlight("m9"))
    }

    /** Un profil ouvert depuis le fil peut rouvrir la même conversation par-dessus : la demande vise celle qu'on voit. */
    @Test
    fun `une conversation empilee sous une autre page ne prend pas la demande de l'ecran visible`() = runTest {
        val bus = ChatRouterBus()
        controller(bus)
        val shown = controller(bus).shown(this)

        bus.requestHighlight("m9", "c1")
        runCurrent()

        assertThat(shown).containsExactly(ChatRouterEvent.Highlight("m9"))
    }

    @Test
    fun `la demande d'une autre conversation reste intacte`() = runTest {
        val bus = ChatRouterBus().apply { requestHighlight("m2", "c2"); requestSearch("c2") }
        assertThat(controller(bus).shown(this)).isEmpty()

        val other = bus.consume("c2")
        assertThat(other.highlightMessageId).isEqualTo("m2")
        assertThat(other.openSearch).isTrue()
    }

    @Test
    fun `le contexte de reponse n'est tenu que pour sa conversation`() = runTest {
        val bus = ChatRouterBus().apply { requestReply(ReplyContextRequest("c1", "s1", "story")) }
        val controller = controller(bus).also { it.shown(this) }

        assertThat(controller.replyContext.value?.targetId).isEqualTo("s1")
        controller.replyContextTaken()
        assertThat(controller.replyContext.value).isNull()
    }
}
