package me.meeshy.app.chat

import com.google.common.truth.Truth.assertThat
import io.mockk.mockk
import io.mockk.verify
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.conversation.LocalMessage
import me.meeshy.sdk.conversation.MessageConsumption
import me.meeshy.sdk.e2ee.libsignal.EndToEndGesture
import me.meeshy.sdk.e2ee.libsignal.EndToEndThreadAccess
import me.meeshy.sdk.model.ApiMessage
import org.junit.Test

/** #14618 — une vue unique scellée se consomme par un signal chiffré ; écrite en clair, par le serveur. */
@OptIn(ExperimentalCoroutinesApi::class)
class AfterReadControllerTest {

    private class FakeHost(override val scope: CoroutineScope) : ChatControllerHost {
        override val conversationId = "c1"
        override val uiState: StateFlow<ChatUiState> =
            MutableStateFlow(ChatUiState(conversationId = "c1", directPeerUserId = "peer", encryptionMode = "e2ee", endToEndAvailable = true))
        override val messages: StateFlow<List<LocalMessage>> = MutableStateFlow(
            listOf(
                LocalMessage(ApiMessage(id = "sealed", conversationId = "c1", isEncrypted = true, encryptionMode = "e2ee")),
                LocalMessage(ApiMessage(id = "clear", conversationId = "c1", content = "avant l'activation")),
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
}
