package me.meeshy.app.chat

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.composer.KeptSharedMedia
import me.meeshy.sdk.composer.SharedMediaAnswer
import me.meeshy.sdk.composer.SharedMediaSearching
import me.meeshy.sdk.model.composer.ComposerFilesFilter
import me.meeshy.sdk.model.composer.SharedMediaAsk
import me.meeshy.sdk.model.composer.ShareableFile
import me.meeshy.sdk.model.mediahub.ConversationMediaKind
import org.junit.Test

/** La recherche dans mes conversations, cache d'abord (#23090), miroir de `SourcesCacheFirstTests`. */
@OptIn(ExperimentalCoroutinesApi::class)
class ComposerSharedMediaTest {

    private val keptFor = mutableMapOf<SharedMediaAsk, KeptSharedMedia>()
    private val asks = mutableListOf<SharedMediaAsk>()
    private var respond: suspend (SharedMediaAsk) -> SharedMediaAnswer = { served("neuf") }
    private val shared = ComposerSharedMedia(
        object : SharedMediaSearching {
            override suspend fun kept(ask: SharedMediaAsk) = keptFor[ask]
            override suspend fun search(ask: SharedMediaAsk): SharedMediaAnswer { asks += ask; return respond(ask) }
        },
    )
    private val media = SharedMediaAsk(ComposerFilesFilter.MEDIA, "")

    private fun typed(text: String) = media.copy(text = text)
    private fun file(id: String) = ShareableFile(id, "c1", "lea", "Léa", "$id.jpg", "image/jpeg", "/f/$id", 1, ConversationMediaKind.VISUAL, 0)
    private fun served(vararg ids: String) = SharedMediaAnswer.Served(ids.map(::file))
    private fun ids() = shared.shown.files.map { it.attachmentId }
    private fun phase() = shared.shown.phase

    @Test
    fun `ce qui est gardé se montre avant le serveur, qui le remplace`() = runTest {
        val gate = CompletableDeferred<SharedMediaAnswer>()
        respond = { gate.await() }
        keptFor[media] = KeptSharedMedia(listOf(file("garde")), isFresh = false)
        launch { shared.answer(media) }
        runCurrent()
        assertThat(ids()).containsExactly("garde")
        assertThat(phase()).isEqualTo(SharedMediaPhase.READING)
        gate.complete(served("neuf"))
        advanceUntilIdle()
        assertThat(ids()).containsExactly("neuf")
        assertThat(phase()).isEqualTo(SharedMediaPhase.ANSWERED)
    }

    @Test
    fun `gardé frais, le serveur ne se redemande pas`() = runTest {
        keptFor[media] = KeptSharedMedia(listOf(file("garde")), isFresh = true)
        shared.answer(media)
        assertThat(asks).isEmpty()
        assertThat(phase()).isEqualTo(SharedMediaPhase.ANSWERED)
    }

    @Test
    fun `gardé vide, même frais, ne conclut pas`() = runTest {
        keptFor[media] = KeptSharedMedia(emptyList(), isFresh = true)
        shared.answer(media)
        assertThat(ids()).containsExactly("neuf")
    }

    @Test
    fun `un verrou qui bouge redemande ce qui était frais, une fois`() = runTest {
        keptFor[media] = KeptSharedMedia(listOf(file("garde")), isFresh = true)
        shared.locksChanged()
        shared.answer(media)
        shared.answer(media)
        assertThat(asks).hasSize(1)
    }

    @Test
    fun `une réponse tardive ne remplace pas une recherche plus récente`() = runTest {
        val late = CompletableDeferred<SharedMediaAnswer>()
        respond = { if (it.text == "ancien") late.await() else served("recent") }
        launch(start = CoroutineStart.UNDISPATCHED) { shared.answer(typed("ancien")) }
        advanceTimeBy(301)
        shared.answer(typed("recent"))
        late.complete(served("ancien"))
        advanceUntilIdle()
        assertThat(asks.map { it.text }).containsExactly("ancien", "recent").inOrder()
        assertThat(ids()).containsExactly("recent")
        assertThat(shared.shown.ask).isEqualTo(typed("recent"))
    }

    @Test
    fun `un mot se cherche une fois tapé, pas à chaque lettre`() = runTest {
        val first = launch { shared.answer(typed("pl")) }
        advanceTimeBy(200)
        first.cancel()
        shared.answer(typed("plage"))
        assertThat(asks.map { it.text }).containsExactly("plage")
    }

    @Test
    fun `en attendant la réponse, la liste de la puce se filtre par le nom`() = runTest {
        respond = { served("plage", "mer") }
        shared.answer(media)
        val gate = CompletableDeferred<SharedMediaAnswer>()
        respond = { gate.await() }
        val job = launch { shared.answer(typed("PLA")) }
        runCurrent()
        assertThat(ids()).containsExactly("plage")
        assertThat(phase()).isEqualTo(SharedMediaPhase.READING)
        job.cancel()
    }

    @Test
    fun `hors ligne ou en panne, ce qui est montré reste, et rien ne se conclut`() = runTest {
        keptFor[media] = KeptSharedMedia(listOf(file("garde")), isFresh = false)
        respond = { SharedMediaAnswer.Offline }
        shared.answer(media)
        assertThat(ids()).containsExactly("garde")
        assertThat(phase()).isEqualTo(SharedMediaPhase.OFFLINE)
        keptFor.clear()
        respond = { SharedMediaAnswer.Failed }
        shared.answer(SharedMediaAsk(ComposerFilesFilter.AUDIOS, ""))
        assertThat(ids()).isEmpty()
        assertThat(phase()).isEqualTo(SharedMediaPhase.FAILED)
    }

    @Test
    fun `revenir à une puce montre sa dernière liste sans attendre l'appareil`() = runTest {
        shared.answer(media)
        respond = { served() }
        shared.answer(SharedMediaAsk(ComposerFilesFilter.AUDIOS, ""))
        assertThat(ids()).isEmpty()
        respond = { CompletableDeferred<SharedMediaAnswer>().await() }
        val job = launch(start = CoroutineStart.UNDISPATCHED) { shared.answer(media) }
        assertThat(ids()).containsExactly("neuf")
        job.cancel()
    }
}
