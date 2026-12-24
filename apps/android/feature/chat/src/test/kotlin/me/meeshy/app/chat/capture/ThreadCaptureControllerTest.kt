package me.meeshy.app.chat.capture

import com.google.common.truth.Truth.assertThat
import io.mockk.every
import io.mockk.mockk
import io.mockk.verify
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.test.runTest
import me.meeshy.app.chat.ChatControllerHost
import me.meeshy.app.chat.ChatUiState
import me.meeshy.sdk.conversation.LocalMessage
import me.meeshy.sdk.model.ApiMessage
import me.meeshy.sdk.model.MeeshyUser
import me.meeshy.sdk.model.analytics.capture.CaptureSight
import me.meeshy.sdk.session.SessionRepository
import org.junit.Test

class ThreadCaptureControllerTest {

    private val plain = "0123456789abcdef01234567"
    private val flame = "fedcba9876543210fedcba98"
    private val notice = "aaaaaaaaaaaaaaaaaaaaaaaa"

    private inner class FakeHost(override val scope: CoroutineScope) : ChatControllerHost {
        override val conversationId = "c1"
        override val uiState: StateFlow<ChatUiState> = MutableStateFlow(ChatUiState(conversationId = "c1"))
        override val messages: StateFlow<List<LocalMessage>> = MutableStateFlow(
            listOf(
                LocalMessage(ApiMessage(id = plain, conversationId = "c1", senderId = "p1", content = "Salut")),
                LocalMessage(ApiMessage(id = flame, conversationId = "c1", senderId = "p1", content = "4812", ephemeralDuration = 30)),
                LocalMessage(ApiMessage(id = notice, conversationId = "c1", messageSource = "system", content = "Awa a rejoint")),
            ),
        )
        override fun reportError(message: String?) = Unit
    }

    private val reporter = mockk<ThreadCaptureReporter>(relaxed = true)
    private val session = mockk<SessionRepository> { every { currentUser } returns MutableStateFlow(MeeshyUser(id = "me", username = "moi")) }

    private fun controller(scope: CoroutineScope) = ThreadCaptureController(reporter, session).apply { attach(FakeHost(scope)) }

    @Test
    fun `ce que montrent les affichages fait le fil visible et ce qui s'y declare`() = runTest {
        val controller = controller(backgroundScope)
        assertThat(controller.sight()).isEqualTo(CaptureSight.NONE)

        controller.noteOnScreen(ThreadSurface.LIST, listOf(plain, flame))

        assertThat(controller.sight().threads).containsExactly("c1")
        assertThat(controller.sight().candidates.filter { it.isDeclared }.map { it.messageId }).containsExactly(flame)
    }

    @Test
    fun `un affichage couvert ne montre rien, celui qui le couvre compte seul`() = runTest {
        val controller = controller(backgroundScope)
        controller.noteOnScreen(ThreadSurface.LIST, listOf(flame))

        controller.noteOnScreen(ThreadSurface.RIVER, listOf(plain))
        controller.noteOnScreen(ThreadSurface.LIST, emptyList())
        assertThat(controller.sight().threads).containsExactly("c1")
        assertThat(controller.sight().candidates.none { it.isDeclared }).isTrue()

        controller.noteOnScreen(ThreadSurface.RIVER, emptyList())
        assertThat(controller.sight()).isEqualTo(CaptureSight.NONE)
    }

    @Test
    fun `une ligne systeme seule ne fait pas un fil visible, et une conversation quittee ne montre plus rien`() = runTest {
        val controller = controller(backgroundScope)
        controller.noteOnScreen(ThreadSurface.LIST, listOf(notice))
        assertThat(controller.sight()).isEqualTo(CaptureSight.NONE)

        controller.noteOnScreen(ThreadSurface.LIST, listOf(plain))
        controller.detach()

        assertThat(controller.sight()).isEqualTo(CaptureSight.NONE)
        verify { reporter.unregister(controller) }
    }
}
