package me.meeshy.app.chat

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.call.PendingVoicemailStore
import me.meeshy.sdk.conversation.LocalMessage
import me.meeshy.sdk.model.AudioKind
import me.meeshy.sdk.model.ContentOrigin
import me.meeshy.sdk.model.call.CallVoicemailOffer
import org.junit.Test

/** « Laisser un message » (#21180) : la conversation de l'appel ouvre le dictaphone et sa prise suit l'appel. */
@OptIn(ExperimentalCoroutinesApi::class)
class VoicemailComposerControllerTest {

    private class FakeHost(override val scope: CoroutineScope, override val conversationId: String) : ChatControllerHost {
        override val uiState: StateFlow<ChatUiState> = MutableStateFlow(ChatUiState(conversationId = conversationId))
        override val messages: StateFlow<List<LocalMessage>> = MutableStateFlow(emptyList())
        override fun reportError(message: String?) = Unit
    }

    private val callId = "507f1f77bcf86cd799439011"

    @Test
    fun `la conversation de l'appel ouvre le dictaphone et sa prise part en messagerie de l'appel`() = runTest(UnconfinedTestDispatcher()) {
        val store = PendingVoicemailStore().apply { leave(CallVoicemailOffer("c1", callId)) }
        val controller = VoicemailComposerController(store).also { it.attach(FakeHost(backgroundScope, "c1")) }

        assertThat(controller.autoStart.value).isTrue()
        val provenance = controller.voiceProvenance()
        assertThat(provenance.origin).isEqualTo(ContentOrigin.CAPTURED)
        assertThat(provenance.audioKind).isEqualTo(AudioKind.VOICEMAIL)
        assertThat(provenance.declaredVoicemailCallId).isEqualTo(callId)
    }

    @Test
    fun `une seule prise l'emporte, la suivante est un vocal ordinaire`() = runTest(UnconfinedTestDispatcher()) {
        val store = PendingVoicemailStore().apply { leave(CallVoicemailOffer("c1", callId)) }
        val controller = VoicemailComposerController(store).also { it.attach(FakeHost(backgroundScope, "c1")) }

        controller.voiceProvenance()
        val next = controller.voiceProvenance()
        assertThat(next.audioKind).isNull()
        assertThat(next.origin).isEqualTo(ContentOrigin.CAPTURED)
        assertThat(controller.callId.value).isNull()
    }

    @Test
    fun `une conversation deja ouverte prend la demande qui arrive`() = runTest(UnconfinedTestDispatcher()) {
        val store = PendingVoicemailStore()
        val controller = VoicemailComposerController(store).also { it.attach(FakeHost(backgroundScope, "c1")) }
        assertThat(controller.autoStart.value).isFalse()

        store.leave(CallVoicemailOffer("c1", callId))

        assertThat(controller.autoStart.value).isTrue()
        assertThat(controller.callId.value).isEqualTo(callId)
    }

    @Test
    fun `une autre conversation n'ouvre rien et ses vocaux restent ordinaires`() = runTest(UnconfinedTestDispatcher()) {
        val store = PendingVoicemailStore().apply { leave(CallVoicemailOffer("c1", callId)) }
        val controller = VoicemailComposerController(store).also { it.attach(FakeHost(backgroundScope, "c2")) }

        assertThat(controller.autoStart.value).isFalse()
        assertThat(controller.voiceProvenance().audioKind).isNull()
        assertThat(store.take("c1")).isEqualTo(callId)
    }

    @Test
    fun `le dictaphone ouvert une fois ne se rouvre pas`() = runTest(UnconfinedTestDispatcher()) {
        val store = PendingVoicemailStore().apply { leave(CallVoicemailOffer("c1", callId)) }
        val controller = VoicemailComposerController(store).also { it.attach(FakeHost(backgroundScope, "c1")) }

        controller.autoStartConsumed()

        assertThat(controller.autoStart.value).isFalse()
        assertThat(controller.callId.value).isEqualTo(callId)
    }
}
