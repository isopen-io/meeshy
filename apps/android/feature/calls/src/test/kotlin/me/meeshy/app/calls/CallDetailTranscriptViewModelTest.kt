package me.meeshy.app.calls

import com.google.common.truth.Truth.assertThat
import io.mockk.coEvery
import io.mockk.coVerify
import io.mockk.every
import io.mockk.mockk
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.setMain
import me.meeshy.sdk.call.CachedCallTranscript
import me.meeshy.sdk.call.CallRecordsRepository
import me.meeshy.sdk.call.CallTranscriptCache
import me.meeshy.sdk.model.MeeshyUser
import me.meeshy.sdk.model.call.CallTranscriptPage
import me.meeshy.sdk.model.call.CallTranscriptState
import me.meeshy.sdk.model.call.PersistedTranscriptSegment
import me.meeshy.sdk.model.call.PersistedTranscriptTranslation
import me.meeshy.sdk.net.ApiError
import me.meeshy.sdk.net.NetworkResult
import me.meeshy.sdk.session.SessionRepository
import org.junit.After
import org.junit.Before
import org.junit.Test

@OptIn(ExperimentalCoroutinesApi::class)
class CallDetailTranscriptViewModelTest {

    private val dispatcher = UnconfinedTestDispatcher()
    private val records: CallRecordsRepository = mockk()
    private val session: SessionRepository = mockk {
        every { currentUser } returns MutableStateFlow(MeeshyUser(id = "me", username = "ada", systemLanguage = "fr"))
    }

    @Before
    fun setUp() {
        Dispatchers.setMain(dispatcher)
    }

    @After
    fun tearDown() {
        Dispatchers.resetMain()
    }

    private val cache: CallTranscriptCache = mockk(relaxUnitFun = true) {
        coEvery { cached(any()) } returns CachedCallTranscript.None
    }
    private var sealed: Boolean? = false

    private fun viewModel() = CallDetailTranscriptViewModel(records, session, cache, CallConversationRegime { sealed })

    private fun request(callId: String = "call-1") = CallTranscriptRequest(
        callId = callId,
        conversationId = "conv-1",
        recordStartedAt = "2026-10-29T10:00:00.000Z",
        youLabel = "Vous",
        participantLabel = "Participant",
    )

    @Test
    fun `dans le journal, ce qui s est dit dans un chat a code ne se lit pas, meme si le code vient d etre pose`() = runTest {
        coEvery { records.fullTranscript("call-1") } returns NetworkResult.Success(page(peerSegment()))
        val locks = kernelLocks()
        val viewModel = CallDetailTranscriptViewModel(records, session, cache, CallConversationRegime { sealed }, callNames(locks))

        listOf("coded", "ranged").forEach { id ->
            viewModel.load(request().copy(conversationId = id, outsideConversation = true))
            assertThat(viewModel.state.value.stateFor("call-1")).isEqualTo(CallTranscriptState.Absent)
        }
        coVerify(exactly = 0) { records.fullTranscript(any()) }

        viewModel.load(request().copy(outsideConversation = true))
        assertThat(viewModel.state.value.stateFor("call-1")).isInstanceOf(CallTranscriptState.Ready::class.java)
        locks.setLock("conv-1", "2222")
        assertThat(viewModel.state.value.stateFor("call-1")).isEqualTo(CallTranscriptState.Absent)
        locks.removeLock("conv-1")
        assertThat(viewModel.state.value.stateFor("call-1")).isInstanceOf(CallTranscriptState.Ready::class.java)
    }

    @Test
    fun `sous sa bulle, derriere son code, le journal d un chat a code se lit`() = runTest {
        coEvery { records.fullTranscript("call-1") } returns NetworkResult.Success(page(peerSegment()))
        val viewModel = CallDetailTranscriptViewModel(records, session, cache, CallConversationRegime { sealed }, callNames(kernelLocks()))
        viewModel.load(request().copy(conversationId = "coded"))
        assertThat(viewModel.state.value.stateFor("call-1")).isInstanceOf(CallTranscriptState.Ready::class.java)
    }

    private fun page(vararg segments: PersistedTranscriptSegment) = CallTranscriptPage(
        callId = "call-1",
        conversationId = "conv-1",
        callStartedAt = "2026-10-29T10:00:00.000Z",
        segments = segments.toList(),
    )

    private fun peerSegment() = PersistedTranscriptSegment(
        id = "s1",
        speakerId = "peer",
        speakerDisplayName = "Zoé",
        text = "Hello",
        language = "en",
        capturedAtMs = 1_793_268_004_000L,
        translations = listOf(PersistedTranscriptTranslation(targetLanguage = "fr", translatedText = "Bonjour")),
    )

    @Test
    fun `stays loading, drawing nothing, until the replay answers`() = runTest {
        val pending = CompletableDeferred<NetworkResult<CallTranscriptPage>>()
        coEvery { records.fullTranscript("call-1") } coAnswers { pending.await() }
        val viewModel = viewModel()

        viewModel.load(request())

        assertThat(viewModel.state.value.state).isEqualTo(CallTranscriptState.Loading)
        pending.complete(NetworkResult.Success(page()))
        assertThat(viewModel.state.value.state).isEqualTo(CallTranscriptState.Absent)
    }

    @Test
    fun `a served journal is projected in the reader's prism`() = runTest {
        coEvery { records.fullTranscript("call-1") } returns NetworkResult.Success(page(peerSegment()))
        val viewModel = viewModel()

        viewModel.load(request())

        val ready = viewModel.state.value.state as CallTranscriptState.Ready
        assertThat(ready.lines.single().text(showOriginal = false)).isEqualTo("Bonjour")
        assertThat(ready.lines.single().speakerName).isEqualTo("Zoé")
    }

    @Test
    fun `a refusal hides the section, a transient failure offers a retry that reloads`() = runTest {
        coEvery { records.fullTranscript("call-1") } returns
            NetworkResult.Failure(ApiError(message = "x", httpStatus = 403))
        val viewModel = viewModel()
        viewModel.load(request())
        assertThat(viewModel.state.value.state).isEqualTo(CallTranscriptState.Absent)

        coEvery { records.fullTranscript("call-2") } returnsMany listOf(
            NetworkResult.Failure(ApiError(message = "offline")),
            NetworkResult.Success(page(peerSegment())),
        )
        viewModel.load(request(callId = "call-2"))
        assertThat(viewModel.state.value.state).isEqualTo(CallTranscriptState.Failed)

        viewModel.retry()
        assertThat(viewModel.state.value.state).isInstanceOf(CallTranscriptState.Ready::class.java)
    }

    @Test
    fun `reopening the same call does not refetch`() = runTest {
        coEvery { records.fullTranscript("call-1") } returns NetworkResult.Success(page(peerSegment()))
        val viewModel = viewModel()

        viewModel.load(request())
        viewModel.load(request())

        coVerify(exactly = 1) { records.fullTranscript("call-1") }
    }

    @Test
    fun `reopening a call whose replay failed tries again`() = runTest {
        coEvery { records.fullTranscript("call-1") } returnsMany listOf(
            NetworkResult.Failure(ApiError(message = "offline")),
            NetworkResult.Success(page(peerSegment())),
        )
        val viewModel = viewModel()

        viewModel.load(request())
        viewModel.load(request())

        assertThat(viewModel.state.value.state).isInstanceOf(CallTranscriptState.Ready::class.java)
    }

    @Test
    fun `another call's lines are never served to the sheet opened next`() = runTest {
        coEvery { records.fullTranscript("call-1") } returns NetworkResult.Success(page(peerSegment()))
        val viewModel = viewModel()
        viewModel.load(request())

        assertThat(viewModel.state.value.stateFor("call-2")).isEqualTo(CallTranscriptState.ReadingCopy)
        assertThat(viewModel.state.value.stateFor("call-1")).isInstanceOf(CallTranscriptState.Ready::class.java)
    }

    @Test
    fun `a call without id never reaches the network`() = runTest {
        val viewModel = viewModel()

        viewModel.load(request(callId = ""))

        assertThat(viewModel.state.value.state).isEqualTo(CallTranscriptState.Absent)
        coVerify(exactly = 0) { records.fullTranscript(any()) }
    }

    @Test
    fun `the encrypted copy is drawn at once and stays when offline`() = runTest {
        coEvery { cache.cached("call-1") } returns CachedCallTranscript.Copy(page(peerSegment()))
        val pending = CompletableDeferred<NetworkResult<CallTranscriptPage>>()
        coEvery { records.fullTranscript("call-1") } coAnswers { pending.await() }
        val viewModel = viewModel()

        viewModel.load(request())
        assertThat(viewModel.state.value.state).isInstanceOf(CallTranscriptState.Ready::class.java)

        pending.complete(NetworkResult.Failure(ApiError(message = "offline")))
        assertThat(viewModel.state.value.state).isInstanceOf(CallTranscriptState.Ready::class.java)
        coVerify(exactly = 0) { cache.drop(any()) }
    }

    @Test
    fun `a served replay revalidates the copy, a refusal removes it`() = runTest {
        val served = page(peerSegment())
        coEvery { records.fullTranscript("call-1") } returns NetworkResult.Success(served)
        coEvery { records.fullTranscript("call-2") } returns NetworkResult.Failure(ApiError(message = "x", httpStatus = 403))
        val viewModel = viewModel()

        viewModel.load(request())
        viewModel.load(request(callId = "call-2"))

        coVerify { cache.store("call-1", served) }
        coVerify { cache.drop("call-2") }
    }

    @Test
    fun `a transcript the reader deleted is neither shown nor fetched again`() = runTest {
        coEvery { cache.cached("call-1") } returns CachedCallTranscript.Dismissed
        val viewModel = viewModel()

        viewModel.load(request())

        assertThat(viewModel.state.value.state).isEqualTo(CallTranscriptState.Absent)
        coVerify(exactly = 0) { records.fullTranscript(any()) }
    }

    @Test
    fun `deleting hides the transcript at once and dismisses it on the device`() = runTest {
        coEvery { records.fullTranscript("call-1") } returns NetworkResult.Success(page(peerSegment()))
        val viewModel = viewModel()
        viewModel.load(request())

        viewModel.delete()

        assertThat(viewModel.state.value.state).isEqualTo(CallTranscriptState.Absent)
        coVerify { cache.dismiss("call-1") }
    }

    @Test
    fun `a conversation sealed end to end fetches no transcript and keeps no copy`() = runTest {
        sealed = true
        val viewModel = viewModel()

        viewModel.load(request())

        assertThat(viewModel.state.value.state).isEqualTo(CallTranscriptState.Absent)
        coVerify(exactly = 0) { records.fullTranscript(any()) }
        coVerify { cache.drop("call-1") }
    }

    /** A1.6 — la bulle qui quitte l'écran annule la lecture des pages ; la rouvrir relit au lieu de rester sur « Loading ». */
    @Test
    fun `a bubble that leaves the screen cancels the page reading and reopening reads again`() = runTest {
        val pending = CompletableDeferred<NetworkResult<CallTranscriptPage>>()
        coEvery { records.fullTranscript("call-1") } coAnswers { pending.await() }
        val viewModel = viewModel()
        viewModel.load(request())

        viewModel.release()
        pending.complete(NetworkResult.Success(page(peerSegment())))

        assertThat(viewModel.state.value.state).isEqualTo(CallTranscriptState.Loading)
        coEvery { records.fullTranscript("call-1") } returns NetworkResult.Success(page(peerSegment()))
        viewModel.load(request())
        assertThat(viewModel.state.value.state).isInstanceOf(CallTranscriptState.Ready::class.java)
    }

    /** A1.6 — un appel que la lecture n'a pas pu finir se montre, mais n'est pas rangé au cache comme s'il était complet. */
    @Test
    fun `a call the reading could not finish is shown but not stored in the cache`() = runTest {
        coEvery { records.fullTranscript("call-1") } returns NetworkResult.Success(page(peerSegment()).copy(hasMore = true))
        val viewModel = viewModel()

        viewModel.load(request())

        assertThat(viewModel.state.value.state).isInstanceOf(CallTranscriptState.Ready::class.java)
        coVerify(exactly = 0) { cache.store(any(), any()) }
    }

    /** A1.14 — avant toute lecture, rien n'est su de l'appel : la bulle montée n'attend pas encore le réseau. */
    @Test
    fun `a journal not yet read is not waiting on the network`() {
        assertThat(viewModel().state.value.stateFor("call-1")).isEqualTo(CallTranscriptState.ReadingCopy)
    }

    /**
     * A1.14 — Cache d'abord : pendant la lecture de la copie chiffrée, le journal n'est pas en attente du réseau, et une
     * copie trouvée se dessine sans être jamais passée par l'attente — l'indicateur ne peut pas clignoter sur un cache plein.
     */
    @Test
    fun `while the encrypted copy is read nothing waits on the network and a found copy never shows the waiting`() = runTest {
        val reading = CompletableDeferred<CachedCallTranscript>()
        coEvery { cache.cached("call-1") } coAnswers { reading.await() }
        coEvery { records.fullTranscript("call-1") } coAnswers { CompletableDeferred<NetworkResult<CallTranscriptPage>>().await() }
        val viewModel = viewModel()
        val seen = mutableListOf<CallTranscriptState>()
        backgroundScope.launch(dispatcher) { viewModel.state.collect { seen += it.state } }

        viewModel.load(request())
        assertThat(viewModel.state.value.state).isEqualTo(CallTranscriptState.ReadingCopy)

        reading.complete(CachedCallTranscript.Copy(page(peerSegment())))
        assertThat(viewModel.state.value.state).isInstanceOf(CallTranscriptState.Ready::class.java)
        assertThat(seen).doesNotContain(CallTranscriptState.Loading)
    }

    /** A1.14 — l'attente ne commence qu'au cache vide : la copie lue n'existe pas, le replay du serveur s'attend. */
    @Test
    fun `an empty cache turns the reading into a wait on the replay`() = runTest {
        val reading = CompletableDeferred<CachedCallTranscript>()
        coEvery { cache.cached("call-1") } coAnswers { reading.await() }
        coEvery { records.fullTranscript("call-1") } coAnswers { CompletableDeferred<NetworkResult<CallTranscriptPage>>().await() }
        val viewModel = viewModel()

        viewModel.load(request())
        assertThat(viewModel.state.value.state).isEqualTo(CallTranscriptState.ReadingCopy)

        reading.complete(CachedCallTranscript.None)
        assertThat(viewModel.state.value.state).isEqualTo(CallTranscriptState.Loading)
    }

    /**
     * A1.6 — rendre la main quand la bulle quitte l'écran arrête la LECTURE, jamais une suppression confirmée : le journal
     * supprimé puis replié aussitôt est bien effacé de l'appareil, et le rouvrir ne le fait pas revenir.
     */
    @Test
    fun `leaving the screen right after deleting still dismisses the transcript and reopening keeps it gone`() = runTest {
        val gate = CompletableDeferred<Unit>()
        var dismissed = false
        coEvery { cache.dismiss("call-1") } coAnswers {
            gate.await()
            dismissed = true
        }
        coEvery { cache.cached("call-1") } coAnswers {
            if (dismissed) CachedCallTranscript.Dismissed else CachedCallTranscript.Copy(page(peerSegment()))
        }
        coEvery { records.fullTranscript("call-1") } returns NetworkResult.Success(page(peerSegment()))
        val viewModel = viewModel()
        viewModel.load(request())

        viewModel.delete()
        viewModel.release()
        viewModel.load(request())
        gate.complete(Unit)

        assertThat(dismissed).isTrue()
        assertThat(viewModel.state.value.state).isEqualTo(CallTranscriptState.Absent)
    }

    /** A1.6 — un journal lu jusqu'au bout ne se relit pas quand sa bulle revient : seule une lecture interrompue reprend. */
    @Test
    fun `a journal read to the end is not read again when its bubble comes back`() = runTest {
        coEvery { records.fullTranscript("call-1") } returns NetworkResult.Success(page(peerSegment()))
        val viewModel = viewModel()
        viewModel.load(request())

        viewModel.release()
        viewModel.load(request())

        coVerify(exactly = 1) { records.fullTranscript("call-1") }
        assertThat(viewModel.state.value.state).isInstanceOf(CallTranscriptState.Ready::class.java)
    }
}
