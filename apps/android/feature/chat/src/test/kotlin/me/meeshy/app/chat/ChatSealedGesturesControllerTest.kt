package me.meeshy.app.chat

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.conversation.LocalMessage
import me.meeshy.sdk.e2ee.libsignal.EndToEndGesture
import me.meeshy.sdk.e2ee.libsignal.EndToEndThreadAccess
import org.junit.Test

/** #14618 — épingler et supprimer pour tous dans un tête-à-tête chiffré : un signal scellé vers le correspondant, ou un refus dit. */
@OptIn(ExperimentalCoroutinesApi::class)
class ChatSealedGesturesControllerTest {

    private class FakeHost(override val scope: CoroutineScope, state: ChatUiState) : ChatControllerHost {
        override val conversationId = "sealed"
        override val uiState: StateFlow<ChatUiState> = MutableStateFlow(state)
        override val messages: StateFlow<List<LocalMessage>> = MutableStateFlow(emptyList())
        override fun reportError(message: String?) = Unit
    }

    private class RecordingThread(private val accepted: Boolean) : EndToEndThreadAccess by EndToEndThreadAccess.None {
        val performed = mutableListOf<Triple<String, String, EndToEndGesture>>()

        override fun perform(conversationId: String, peerUserId: String, gesture: EndToEndGesture): Deferred<Boolean> {
            performed += Triple(conversationId, peerUserId, gesture)
            return CompletableDeferred(accepted)
        }
    }

    private val sealedDirect =
        ChatUiState(conversationId = "sealed", directPeerUserId = "peer", encryptionMode = "e2ee", endToEndAvailable = true)

    @Test
    fun `a pin and a deletion leave as sealed signals to the contact`() = runTest {
        val thread = RecordingThread(accepted = true)
        val controller = ChatSealedGesturesController(thread).apply { attach(FakeHost(backgroundScope, sealedDirect)) }

        controller.setPinned("m1", pinned = true)
        controller.deleteForEveryone("m2")
        runCurrent()

        assertThat(thread.performed).containsExactly(
            Triple("sealed", "peer", EndToEndGesture.Pin("m1", pinned = true)),
            Triple("sealed", "peer", EndToEndGesture.DeleteForEveryone("m2")),
        ).inOrder()
        assertThat(controller.refusals.value).isEqualTo(0)
    }

    @Test
    fun `a refused gesture is said`() = runTest {
        val controller = ChatSealedGesturesController(RecordingThread(accepted = false)).apply { attach(FakeHost(backgroundScope, sealedDirect)) }

        controller.deleteForEveryone("m2")
        runCurrent()

        assertThat(controller.refusals.value).isEqualTo(1)
    }

    @Test
    fun `nothing leaves where this device cannot seal`() = runTest {
        val thread = RecordingThread(accepted = true)
        val controller = ChatSealedGesturesController(thread)
            .apply { attach(FakeHost(backgroundScope, sealedDirect.copy(endToEndAvailable = false))) }

        controller.setPinned("m1", pinned = true)
        runCurrent()

        assertThat(thread.performed).isEmpty()
    }
}
