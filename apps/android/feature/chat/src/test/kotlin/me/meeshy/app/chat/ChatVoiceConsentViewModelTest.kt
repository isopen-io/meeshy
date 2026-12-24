package me.meeshy.app.chat

import app.cash.turbine.test
import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.setMain
import me.meeshy.sdk.attachment.TranscriptionConsentRefusal
import me.meeshy.sdk.attachment.TranscriptionConsentRefusals
import me.meeshy.sdk.voice.VoiceConsentGateProviding
import me.meeshy.sdk.voice.VoiceConsentNotGrantedException
import org.junit.After
import org.junit.Before
import org.junit.Test

/** Le consentement vocal lu par le fil (iOS `ConversationViewModel.voiceConsentMissing`) : au chargement, au retour, après octroi. */
@OptIn(ExperimentalCoroutinesApi::class)
class ChatVoiceConsentViewModelTest {

    private val dispatcher = StandardTestDispatcher()

    @Before fun setUp() = Dispatchers.setMain(dispatcher)

    @After fun tearDown() = Dispatchers.resetMain()

    private class FakeGate(
        var known: Boolean = false,
        var missing: Boolean = true,
        var grantFailure: Exception? = null,
    ) : VoiceConsentGateProviding {
        var fetches = 0
        var grants = 0
        var pendingGrant: CompletableDeferred<Unit>? = null

        override val isKnownGranted: Boolean get() = known

        override suspend fun fetchMissing(): Boolean {
            fetches++
            return missing
        }

        override suspend fun grant() {
            grants++
            pendingGrant?.await()
            grantFailure?.let { throw it }
        }
    }

    private class FakeRefusals(waiting: TranscriptionConsentRefusal? = null) : TranscriptionConsentRefusals {
        override val refusal = MutableStateFlow(waiting)
        val resumed = mutableListOf<TranscriptionConsentRefusal>()

        override suspend fun resume(refusal: TranscriptionConsentRefusal) {
            resumed += refusal
            this.refusal.value = null
        }

        override fun dismiss() {
            refusal.value = null
        }
    }

    private val waiting = TranscriptionConsentRefusal("m1", "a1")

    @Test
    fun `activer sur un refus de transcription la relance une fois l'accord confirme`() = runTest(dispatcher) {
        val gate = FakeGate().apply { pendingGrant = CompletableDeferred() }
        val refusals = FakeRefusals(waiting)
        val viewModel = ChatVoiceConsentViewModel(gate, refusals)

        viewModel.grantThenTranscribe(waiting)
        advanceUntilIdle()
        assertThat(refusals.resumed).isEmpty()

        gate.pendingGrant?.complete(Unit)
        advanceUntilIdle()
        assertThat(refusals.resumed).containsExactly(waiting)
    }

    @Test
    fun `un accord refuse par la passerelle ne relance aucune transcription`() = runTest(dispatcher) {
        val refusals = FakeRefusals(waiting)
        val viewModel = ChatVoiceConsentViewModel(FakeGate(grantFailure = VoiceConsentNotGrantedException("refused")), refusals)

        viewModel.grantThenTranscribe(waiting)
        advanceUntilIdle()

        assertThat(refusals.resumed).isEmpty()
        assertThat(viewModel.refusal.value).isNull()
    }

    @Test
    fun `le vocal part apres l'accord confirme`() = runTest(dispatcher) {
        val gate = FakeGate().apply { pendingGrant = CompletableDeferred() }
        var sends = 0
        ChatVoiceConsentViewModel(gate, FakeRefusals()).grantThenSend { sends++ }
        runCurrent()
        assertThat(sends).isEqualTo(0)

        gate.pendingGrant?.complete(Unit)
        advanceUntilIdle()
        assertThat(sends).isEqualTo(1)
    }

    @Test
    fun `un second appui pendant l'accord n'envoie pas deux fois, et le popup reste devant le fil`() = runTest(dispatcher) {
        val gate = FakeGate().apply { pendingGrant = CompletableDeferred() }
        val viewModel = ChatVoiceConsentViewModel(gate, FakeRefusals())
        var sends = 0
        viewModel.grantThenSend { sends++ }
        viewModel.grantThenSend { sends++ }
        runCurrent()
        assertThat(viewModel.granting.value).isTrue()

        gate.pendingGrant?.complete(Unit)
        advanceUntilIdle()
        assertThat(sends).isEqualTo(1)
        assertThat(gate.grants).isEqualTo(1)
        assertThat(viewModel.granting.value).isFalse()
    }

    @Test
    fun `le vocal part aussi quand l'accord est refuse ou reste sans reponse`() = runTest(dispatcher) {
        var sends = 0
        ChatVoiceConsentViewModel(FakeGate(grantFailure = VoiceConsentNotGrantedException("refused")), FakeRefusals()).grantThenSend { sends++ }
        ChatVoiceConsentViewModel(FakeGate().apply { pendingGrant = CompletableDeferred() }, FakeRefusals()).grantThenSend { sends++ }
        advanceUntilIdle()

        assertThat(sends).isEqualTo(2)
    }

    @Test
    fun `un consentement manquant se lit au chargement`() = runTest(dispatcher) {
        val viewModel = ChatVoiceConsentViewModel(FakeGate(missing = true), FakeRefusals())

        viewModel.refresh()
        advanceUntilIdle()

        assertThat(viewModel.missing.value).isTrue()
    }

    @Test
    fun `un consentement connu ne coute aucune requete`() = runTest(dispatcher) {
        val gate = FakeGate(known = true)
        val viewModel = ChatVoiceConsentViewModel(gate, FakeRefusals())

        viewModel.refresh()
        advanceUntilIdle()

        assertThat(viewModel.missing.value).isFalse()
        assertThat(gate.fetches).isEqualTo(0)
    }

    @Test
    fun `la note disparait au retour quand le consentement a ete donne dans les reglages`() = runTest(dispatcher) {
        val gate = FakeGate(missing = true)
        val viewModel = ChatVoiceConsentViewModel(gate, FakeRefusals())
        viewModel.refresh()
        advanceUntilIdle()
        assertThat(viewModel.missing.value).isTrue()

        gate.known = true
        viewModel.refresh()

        assertThat(viewModel.missing.value).isFalse()
    }

    @Test
    fun `le popup d'envoi ne se propose qu'une fois, pour un audio, quand le consentement manque`() = runTest(dispatcher) {
        val viewModel = ChatVoiceConsentViewModel(FakeGate(missing = true), FakeRefusals())
        viewModel.refresh()
        advanceUntilIdle()

        assertThat(viewModel.claimSendPrompt(hasAudio = false)).isFalse()
        assertThat(viewModel.claimSendPrompt(hasAudio = true)).isTrue()
        assertThat(viewModel.claimSendPrompt(hasAudio = true)).isFalse()
    }

    @Test
    fun `sans consentement manquant l'envoi d'un audio part sans popup`() = runTest(dispatcher) {
        val viewModel = ChatVoiceConsentViewModel(FakeGate(missing = false), FakeRefusals())
        viewModel.refresh()
        advanceUntilIdle()

        assertThat(viewModel.claimSendPrompt(hasAudio = true)).isFalse()
    }

    @Test
    fun `activer fait tomber la note avant la reponse de la passerelle`() = runTest(dispatcher) {
        val gate = FakeGate(missing = true).apply { pendingGrant = CompletableDeferred() }
        val viewModel = ChatVoiceConsentViewModel(gate, FakeRefusals())
        viewModel.refresh()
        advanceUntilIdle()

        viewModel.grantThenSend {}

        assertThat(viewModel.missing.value).isFalse()
        advanceUntilIdle()
        assertThat(gate.grants).isEqualTo(1)
        gate.pendingGrant?.complete(Unit)
        advanceUntilIdle()
        assertThat(viewModel.missing.value).isFalse()
    }

    @Test
    fun `un octroi refuse restaure la note et le dit`() = runTest(dispatcher) {
        val gate = FakeGate(missing = true, grantFailure = VoiceConsentNotGrantedException("refused"))
        val viewModel = ChatVoiceConsentViewModel(gate, FakeRefusals())
        viewModel.refresh()
        advanceUntilIdle()

        viewModel.grantFailures.test {
            viewModel.grantThenSend {}
            advanceUntilIdle()
            awaitItem()
        }

        assertThat(viewModel.missing.value).isTrue()
    }

    @Test
    fun `une relecture lancee avant l'octroi ne ramene pas la note`() = runTest(dispatcher) {
        val gate = FakeGate(missing = true)
        val viewModel = ChatVoiceConsentViewModel(gate, FakeRefusals())

        viewModel.refresh()
        viewModel.grantThenSend {}
        advanceUntilIdle()

        assertThat(viewModel.missing.value).isFalse()
    }
}
