package me.meeshy.app.chat.space

import com.google.common.truth.Truth.assertThat
import java.io.File
import java.io.IOException
import java.nio.file.Files
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.yield
import me.meeshy.app.chat.ComposerFilesState
import me.meeshy.app.chat.ComposerPanelSearches
import me.meeshy.core.kernel.keep.KernelKeepSource
import me.meeshy.sdk.composer.ComposerFileCopy
import me.meeshy.sdk.composer.ComposerFilesSource
import me.meeshy.sdk.composer.KeptSharedMedia
import me.meeshy.sdk.composer.SharedMediaAnswer
import me.meeshy.sdk.media.MediaIntake
import me.meeshy.sdk.media.MediaUploadItem
import me.meeshy.sdk.media.MediaUploadSource
import me.meeshy.sdk.model.KeepProvenance
import me.meeshy.sdk.model.composer.ShareableFile
import me.meeshy.sdk.model.composer.SharedMediaAsk
import me.meeshy.sdk.model.mediahub.ConversationMediaKind
import me.meeshy.ui.component.viewer.AlreadyInPhoneSignal
import org.junit.After
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** Ce qu'un toucher, « Garder » et « Enregistrer » font d'une copie de l'espace Meeshy (#24442). */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class MeeshySpaceActionsTest {

    private val root = Files.createTempDirectory("space").toFile()
    private val cache = File(root, "cache").apply { mkdirs() }
    private val taking = MeeshySpaceTaking()
    private val failed = mutableListOf<String>()
    private val source = Source()
    private val files = ComposerFilesState(ComposerPanelSearches(), source)

    private inner class Source : ComposerFilesSource {
        var answer: suspend (ShareableFile) -> ComposerFileCopy = { ComposerFileCopy.Ready(prepared(it.attachmentId)) }
        override val me = "moi"
        override val lockedConversations: Flow<Set<String>> = flowOf(emptySet())
        override val searchesConversations = true
        override suspend fun recent(): List<ShareableFile> = emptyList()
        override suspend fun kept(ask: SharedMediaAsk): KeptSharedMedia? = null
        override suspend fun search(ask: SharedMediaAsk): SharedMediaAnswer = SharedMediaAnswer.Served(emptyList())
        override suspend fun copy(file: ShareableFile) = answer(file)
    }

    @After
    fun erase() {
        root.deleteRecursively()
    }

    private fun prepared(id: String) = File(File(root, "composer-files/$id").apply { mkdirs() }, "$id.jpg").apply { writeText(id) }

    private fun photo(id: String, at: Long = 5L, sender: String? = "Léa") =
        ShareableFile(id, "c1", "lea", sender, "$id.jpg", "image/jpeg", "/f/$id", 1L, ConversationMediaKind.VISUAL, at)

    private fun touch(file: ShareableFile) = runBlocking { taking.toggle(file, files, cache) { failed += it.name } }

    private fun copies() = MediaIntake.directory(cache).listFiles().orEmpty().toList()

    @Test
    fun `un toucher choisit le média, sa copie nommée comme lui, un second le retire et l'efface`() {
        touch(photo("plage"))
        assertThat(taking.rank("attachment:plage")).isEqualTo(1)
        assertThat(taking.pieces.single().item.fileName).isEqualTo("plage.jpg")
        assertThat(copies()).hasSize(1)
        assertThat(File(root, "composer-files/plage").exists()).isFalse()

        touch(photo("plage"))
        assertThat(taking.pieces).isEmpty()
        assertThat(copies()).isEmpty()
        assertThat(failed).isEmpty()
    }

    @Test
    fun `un média que le serveur ne sert plus le dit, et ne commence pas de sélection`() {
        source.answer = { ComposerFileCopy.Unreachable }
        touch(photo("plage"))
        assertThat(failed).containsExactly("plage.jpg")
        assertThat(taking.isChoosing).isFalse()
    }

    @Test
    fun `une copie qui finit après la fermeture de l'écran ne reste pas sur le téléphone`() = runBlocking {
        val gate = CompletableDeferred<Unit>()
        source.answer = { gate.await(); ComposerFileCopy.Ready(prepared(it.attachmentId)) }
        val touched = launch { taking.toggle(photo("plage"), files, cache) { failed += it.name } }
        yield()
        taking.close()
        gate.complete(Unit)
        touched.join()
        assertThat(taking.pieces).isEmpty()
        assertThat(copies()).isEmpty()
    }

    @Test
    fun `annuler pendant une copie ne rouvre pas la sélection quand elle arrive`() = runBlocking {
        val gate = CompletableDeferred<Unit>()
        source.answer = { gate.await(); ComposerFileCopy.Ready(prepared(it.attachmentId)) }
        val touched = launch { taking.toggle(photo("plage"), files, cache) { failed += it.name } }
        yield()
        taking.cancel()
        gate.complete(Unit)
        touched.join()
        assertThat(taking.pieces).isEmpty()
        assertThat(taking.isChoosing).isFalse()
        assertThat(copies()).isEmpty()

        touch(photo("plage"))
        assertThat(taking.rank("attachment:plage")).isEqualTo(1)
    }

    @Test
    fun `une copie annulée qui échoue ne se dit plus`() = runBlocking {
        val gate = CompletableDeferred<Unit>()
        source.answer = { gate.await(); ComposerFileCopy.Unreachable }
        val touched = launch { taking.toggle(photo("plage"), files, cache) { failed += it.name } }
        yield()
        taking.cancel()
        gate.complete(Unit)
        touched.join()
        assertThat(failed).isEmpty()
    }

    @Test
    fun `garder remet chaque copie avec son auteur et sa date, et la prête jusqu'à la fin de la lecture`() {
        touch(photo("plage"))
        touch(photo("note", at = 0L))
        val requests = taking.keepRequests(taking.pieces) { "content://files/${it.fileName}" }
        assertThat(requests.map { it.name }).containsExactly("plage.jpg", "note.jpg").inOrder()
        assertThat(requests.map { it.source }.distinct()).containsExactly(KernelKeepSource.CONVERSATION)
        assertThat(requests.map { it.piece }).containsExactly("plage", "note").inOrder()
        assertThat(requests[0].provenance).isEqualTo(KeepProvenance("Léa", 5L))
        assertThat(requests[1].provenance).isNull()

        taking.close()
        assertThat(copies()).hasSize(2)
        requests.forEach { it.release() }
        assertThat(copies()).isEmpty()
    }

    @Test
    fun `une copie sans adresse n'est ni remise au Kernel ni retenue`() {
        touch(photo("plage"))
        assertThat(taking.keepRequests(taking.pieces) { null }).isEmpty()
        taking.close()
        assertThat(copies()).isEmpty()
    }

    private fun save(answers: List<Result<Unit>>): Pair<Boolean?, List<String>> {
        val asked = mutableListOf<String>()
        val said = runBlocking {
            taking.saveAll(taking.pieces) { file, item -> asked += item.fileName; assertThat(file.exists()).isTrue(); answers[asked.size - 1] }
        }
        return said to asked
    }

    @Test
    fun `plusieurs médias s'enregistrent d'affilée et le disent une fois, un échec s'arrête et se dit`() {
        listOf("a", "b", "c").forEach { touch(photo(it)) }
        assertThat(save(listOf(DONE, DONE, DONE))).isEqualTo(true to listOf("a.jpg", "b.jpg", "c.jpg"))
        assertThat(save(listOf(DONE, Result.failure(IOException("disque plein"))))).isEqualTo(false to listOf("a.jpg", "b.jpg"))
    }

    @Test
    fun `un média déjà dans le téléphone pose sa question, et n'arrête pas les autres`() {
        listOf("a", "b").forEach { touch(photo(it)) }
        assertThat(save(listOf(ALREADY, DONE))).isEqualTo(true to listOf("a.jpg", "b.jpg"))
        assertThat(save(listOf(ALREADY, ALREADY)).first).isNull()
    }

    @Test
    fun `une copie tenue en mémoire ne s'enregistre pas`() {
        taking.take(MeeshySpacePiece(photo("a"), MediaUploadItem(byteArrayOf(1), "a.jpg", "image/jpeg"), scene = null))
        assertThat(taking.pieces.single().item.source).isInstanceOf(MediaUploadSource.InMemory::class.java)
        assertThat(save(emptyList())).isEqualTo(false to emptyList<String>())
    }

    private companion object {
        val DONE = Result.success(Unit)
        val ALREADY = Result.failure<Unit>(AlreadyInPhoneSignal())
    }
}
