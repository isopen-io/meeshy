package me.meeshy.app.chat

import com.google.common.truth.Truth.assertThat
import io.mockk.every
import io.mockk.mockk
import io.mockk.verify
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.conversation.LocalMessage
import me.meeshy.sdk.conversation.MessageConsumption
import me.meeshy.sdk.e2ee.libsignal.EndToEndGesture
import me.meeshy.sdk.e2ee.libsignal.EndToEndThreadAccess
import me.meeshy.sdk.model.ApiMessage
import me.meeshy.sdk.model.MeeshyUser
import me.meeshy.sdk.session.SessionRepository
import org.junit.Test

/** #14618 — une vue unique scellée se consomme par un signal chiffré ; écrite en clair, par le serveur. */
@OptIn(ExperimentalCoroutinesApi::class)
class AfterReadControllerTest {

    private class FakeHost(override val scope: CoroutineScope, viewer: ConversationGallery? = null) : ChatControllerHost {
        override val conversationId = "c1"
        override val uiState: StateFlow<ChatUiState> =
            MutableStateFlow(
                ChatUiState(
                    conversationId = "c1", directPeerUserId = "peer", encryptionMode = "e2ee", endToEndAvailable = true, imageViewer = viewer,
                ),
            )
        override val messages: StateFlow<List<LocalMessage>> = MutableStateFlow(
            listOf(
                LocalMessage(ApiMessage(id = "sealed", conversationId = "c1", isEncrypted = true, encryptionMode = "e2ee")),
                LocalMessage(ApiMessage(id = "clear", conversationId = "c1", content = "avant l'activation")),
                LocalMessage(ApiMessage(id = "mine", conversationId = "c1", senderId = "me", content = "avant l'activation")),
            ),
        )
        override fun reportError(message: String?) = Unit
    }

    @Test
    fun `a sealed view-once is consumed by a signal and a clear one by the server`() = runTest {
        val performed = mutableListOf<EndToEndGesture>()
        val thread = object : EndToEndThreadAccess by EndToEndThreadAccess.None {
            override fun perform(conversationId: String, peerUserId: String, gesture: EndToEndGesture): Deferred<Boolean> =
                CompletableDeferred(performed.add(gesture))
        }
        val consumption = mockk<MessageConsumption>(relaxed = true)
        val controller = AfterReadController(consumption, mockk(relaxed = true), thread).apply { attach(FakeHost(backgroundScope)) }

        controller.consumeViewOnce("sealed")
        controller.consumeViewOnce("clear")
        controller.consumeViewOnce("unknown")
        runCurrent()

        assertThat(performed).containsExactly(EndToEndGesture.ViewOnceOpened("sealed"), EndToEndGesture.ViewOnceOpened("unknown"))
        verify(exactly = 1) { consumption.consumeViewOnce("c1", "clear") }
        verify(exactly = 0) { consumption.consumeViewOnce("c1", "sealed") }
        verify(exactly = 0) { consumption.consumeViewOnce("c1", "unknown") }
        verify { consumption.forgetViewOnce("unknown") }
    }

    @Test
    fun `the viewer and the bubble closing the same opening consume it once`() = runTest {
        val consumption = mockk<MessageConsumption>(relaxed = true)
        val controller = AfterReadController(consumption, mockk(relaxed = true), EndToEndThreadAccess.None).apply { attach(FakeHost(backgroundScope)) }

        controller.consumeViewOnce("clear")
        controller.consumeViewOnce("clear")

        verify(exactly = 1) { consumption.consumeViewOnce("c1", "clear") }
    }

    private fun viewer(vararg messageIds: String, isViewOnce: Boolean = true) =
        ConversationGallery(messageIds.map { GalleryPage(url = "content://test/$it", messageId = it, isViewOnce = isViewOnce) }, startIndex = 0)

    private fun session(): SessionRepository =
        mockk(relaxed = true) { every { currentUser } returns MutableStateFlow(MeeshyUser(id = "me", username = "moi")) }

    private fun TestScope.controller(consumption: MessageConsumption, viewer: ConversationGallery?) =
        AfterReadController(consumption, session(), EndToEndThreadAccess.None).apply { attach(FakeHost(backgroundScope, viewer)) }

    /** #26446 — Accueil puis app balayée : la visionneuse ne se referme jamais, la sortie consomme à sa place. */
    @Test
    fun `leaving with a view-once in the viewer consumes it once, whatever closes next`() = runTest {
        val consumption = mockk<MessageConsumption>(relaxed = true)
        val controller = controller(consumption, viewer("clear"))

        assertThat(controller.consumeOnExit()).isTrue()
        verify(exactly = 1) { consumption.consumeViewOnce("c1", "clear") }
        controller.consumeViewOnce("clear")
        controller.detach()

        verify(exactly = 1) { consumption.consumeViewOnce("c1", "clear") }
    }

    @Test
    fun `leaving the thread for good consumes what the viewer still shows`() = runTest {
        val consumption = mockk<MessageConsumption>(relaxed = true)

        controller(consumption, viewer("clear")).detach()

        verify(exactly = 1) { consumption.consumeViewOnce("c1", "clear") }
    }

    /** #26446 — un texte révélé dans sa bulle, puis Accueil et app balayée : aucune porte de la bulle ne court. */
    @Test
    fun `leaving consumes once the text revealed in its bubble, and spares the author's`() = runTest {
        listOf<(AfterReadController) -> Unit>({ it.consumeOnExit() }, { it.detach() }).forEach { leave ->
            val consumption = mockk<MessageConsumption>(relaxed = true)
            val controller = controller(consumption, viewer = null)
            controller.noteViewOnceRevealed("clear")
            controller.noteViewOnceRevealed("mine")

            leave(controller)
            verify(exactly = 1) { consumption.consumeViewOnce("c1", "clear") }
            assertThat(controller.leaveViewOnce("clear")).isTrue()
            controller.detach()

            verify(exactly = 1) { consumption.consumeViewOnce(any(), any()) }
        }
    }

    @Test
    fun `a bubble left on the author's own text is spared`() = runTest {
        val consumption = mockk<MessageConsumption>(relaxed = true)

        assertThat(controller(consumption, viewer = null).leaveViewOnce("mine")).isFalse()

        verify(exactly = 0) { consumption.consumeViewOnce(any(), any()) }
    }

    @Test
    fun `leaving spares the author's own view-once and an ordinary photo`() = runTest {
        val consumption = mockk<MessageConsumption>(relaxed = true)

        assertThat(controller(consumption, viewer("mine")).consumeOnExit()).isFalse()
        assertThat(controller(consumption, viewer("clear", isViewOnce = false)).consumeOnExit()).isFalse()
        assertThat(controller(consumption, null).consumeOnExit()).isFalse()

        verify(exactly = 0) { consumption.consumeViewOnce(any(), any()) }
    }

    @Test
    fun `an opening whose erasure failed is retried by the next close, and announced once`() = runTest {
        val performed = mutableListOf<EndToEndGesture>()
        val thread = object : EndToEndThreadAccess by EndToEndThreadAccess.None {
            override fun perform(conversationId: String, peerUserId: String, gesture: EndToEndGesture): Deferred<Boolean> =
                CompletableDeferred(performed.add(gesture))
        }
        val consumption = mockk<MessageConsumption>(relaxed = true)
        every { consumption.consumeViewOnce("c1", "clear") } returnsMany listOf(CompletableDeferred(false), CompletableDeferred(true))
        every { consumption.forgetViewOnce("sealed") } returnsMany listOf(CompletableDeferred(false), CompletableDeferred(true))
        val controller = AfterReadController(consumption, session(), thread).apply { attach(FakeHost(backgroundScope)) }

        repeat(3) { controller.consumeViewOnce("clear") }
        repeat(3) { controller.consumeViewOnce("sealed") }

        verify(exactly = 2) { consumption.consumeViewOnce("c1", "clear") }
        verify(exactly = 2) { consumption.forgetViewOnce("sealed") }
        assertThat(performed).containsExactly(EndToEndGesture.ViewOnceOpened("sealed"))
    }

    /** #26446 — la photo refermée n'est plus dans la visionneuse : la sortie la retente quand même. */
    @Test
    fun `leaving retries a closed photo whose erasure failed, without reopening it`() = runTest {
        val consumption = mockk<MessageConsumption>(relaxed = true)
        every { consumption.consumeViewOnce("c1", "clear") } returnsMany listOf(CompletableDeferred(false), CompletableDeferred(true))
        val controller = controller(consumption, viewer = null)

        controller.consumeViewOnce("clear")
        repeat(2) { controller.consumeOnExit() }
        controller.detach()

        verify(exactly = 2) { consumption.consumeViewOnce("c1", "clear") }
    }

    /** #26446 — le clair est parti d'ici, mais personne ne l'a su : la sortie suivante le redit, une fois. */
    @Test
    fun `an opened signal that failed leaves again on exit, never twice while in flight or once sent`() = runTest {
        val outcomes = ArrayDeque(listOf(CompletableDeferred<Boolean>(), CompletableDeferred(true)))
        val first = outcomes.first()
        var sent = 0
        val thread = object : EndToEndThreadAccess by EndToEndThreadAccess.None {
            override fun perform(conversationId: String, peerUserId: String, gesture: EndToEndGesture): Deferred<Boolean> =
                outcomes.removeFirst().also { sent++ }
        }
        val consumption = mockk<MessageConsumption>(relaxed = true)
        every { consumption.forgetViewOnce("sealed") } returns CompletableDeferred(true)
        val controller = AfterReadController(consumption, session(), thread).apply { attach(FakeHost(backgroundScope)) }

        controller.consumeViewOnce("sealed")
        controller.consumeOnExit()
        assertThat(sent).isEqualTo(1)

        first.complete(false)
        repeat(2) { controller.consumeOnExit() }

        assertThat(sent).isEqualTo(2)
        verify(exactly = 1) { consumption.forgetViewOnce("sealed") }
    }
}
