package me.meeshy.app.chat

import com.google.common.truth.Truth.assertThat
import java.io.File
import java.io.IOException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.yield
import me.meeshy.core.kernel.scenes.InMemorySceneLibraryMemory
import me.meeshy.core.kernel.scenes.SceneLibraryAbsent
import me.meeshy.core.kernel.scenes.SceneMediaCache
import me.meeshy.core.kernel.scenes.ScenePage
import me.meeshy.core.kernel.scenes.SceneSource
import me.meeshy.sdk.composer.ComposerFileCopy
import me.meeshy.sdk.composer.ComposerFilesSource
import me.meeshy.sdk.composer.KeptSharedMedia
import me.meeshy.sdk.composer.SharedMediaAnswer
import me.meeshy.sdk.model.composer.ComposerFilesFilter
import me.meeshy.sdk.model.composer.ComposerPanelSearchOutcome
import me.meeshy.sdk.model.composer.ShareableFile
import me.meeshy.sdk.model.composer.SharedMediaAsk
import me.meeshy.sdk.model.mediahub.ConversationMediaKind
import me.meeshy.sdk.model.composer.HeldContent
import me.meeshy.sdk.model.composer.PendingAttachment
import me.meeshy.sdk.model.composer.PendingAttachmentType
import me.meeshy.ui.component.composer.ComposerDrawerTab
import me.meeshy.ui.component.kernel.KernelWorkFile
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

/** Les puces de fichier de l'onglet Meeshy, leur recherche et leur lecture (#23090), miroir de `ComposerFilesShelfTests`. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class ComposerFilesStateTest {

    private class Files(var files: List<ShareableFile>) : ComposerFilesSource {
        var reads = 0
        var fails = false
        var answer: suspend () -> ComposerFileCopy = { ComposerFileCopy.Ready(File("/tmp/x")) }
        override val me = "moi"
        val locks = MutableStateFlow(emptySet<String>())
        var knowsLocks = true
        override val lockedConversations: Flow<Set<String>> get() = locks
        override suspend fun recent(): List<ShareableFile>? {
            reads++
            if (fails) throw IOException("base occupée")
            return files.filterNot { it.conversationId in locks.value }.takeIf { knowsLocks }
        }
        var registered = true
        override val searchesConversations: Boolean get() = registered
        override suspend fun kept(ask: SharedMediaAsk): KeptSharedMedia? = null
        var served: List<ShareableFile> = emptyList()
        override suspend fun search(ask: SharedMediaAsk): SharedMediaAnswer = SharedMediaAnswer.Served(served)
        override suspend fun copy(file: ShareableFile) = answer()
    }

    private val source = Files(ALL)
    private val searches = ComposerPanelSearches()
    private var clock = 1_000_000L

    private fun scenes() = SceneSource({ _, _, _ -> ScenePage(emptyList(), null) }, SceneMediaCache(), owner = { "moi" })
    private fun state(scenes: SceneSource? = null) = ComposerFilesState(searches, source, scenes) { clock }.also { runBlocking { it.follow { it.refresh() } } }
    /** L'hôte suit les verrous tant que la barre vit ; [block] tourne pendant ce temps. */
    private suspend fun ComposerFilesState.follow(block: suspend () -> Unit) = coroutineScope {
        val following = launch(start = CoroutineStart.UNDISPATCHED) { followLocks() }
        yield()
        block()
        following.cancel()
    }

    private fun write(text: String) = searches.write(ComposerDrawerTab.Meeshy, text)
    private fun ComposerFilesState.ids() = found.map { it.attachmentId }

    @Test
    fun `Récents montre tout dans l'ordre, chaque type ses fichiers`() {
        val files = state()
        assertThat(files.ids()).containsExactly("contrat", "note", "photos").inOrder()
        files.choose(ComposerFilesFilter.PDF)
        assertThat(files.ids()).containsExactly("contrat")
        files.choose(ComposerFilesFilter.ARCHIVES)
        assertThat(files.ids()).containsExactly("photos")
    }

    @Test
    fun `la recherche s'ajoute à la puce, et chercher partout mène à Récents en gardant le texte`() {
        val files = state()
        files.choose(ComposerFilesFilter.PDF)
        write("note")
        assertThat(files.ids()).isEmpty()
        assertThat(files.outcome).isEqualTo(ComposerPanelSearchOutcome.ELSEWHERE)
        files.searchEverywhere()
        assertThat(files.chosen).isEqualTo(ComposerFilesFilter.RECENTS)
        assertThat(files.ids()).containsExactly("note")
        assertThat(searches.text(ComposerDrawerTab.Meeshy)).isEqualTo("note")
        write("introuvable")
        assertThat(files.outcome).isEqualTo(ComposerPanelSearchOutcome.NOTHING)
        files.clearSearch()
        assertThat(files.ids()).hasSize(3)
    }

    @Test
    fun `tant que la première lecture n'a pas répondu, chercher attend`() {
        val files = ComposerFilesState(searches, source) { clock }
        write("note")
        assertThat(files.isLoaded).isFalse()
        assertThat(files.outcome).isEqualTo(ComposerPanelSearchOutcome.READING)
    }

    @Test
    fun `le champ ne paraît que s'il y a un fichier à chercher`() {
        assertThat(state().servesSearch).isTrue()
        source.files = emptyList()
        assertThat(state().servesSearch).isFalse()
    }

    @Test
    fun `la base ne se relit qu'après trois minutes, et la liste servie reste si la lecture échoue`() = runBlocking<Unit> {
        val files = state()
        files.refresh()
        assertThat(source.reads).isEqualTo(1)
        clock += 180_000
        source.files = listOf(file("nouveau", "Nouveau.pdf")) + ALL
        files.refresh()
        assertThat(files.ids().first()).isEqualTo("nouveau")
        clock += 180_000
        source.fails = true
        files.refresh()
        assertThat(files.ids()).hasSize(4)
    }

    @Test
    fun `une pièce disparue quitte la liste et n'y revient pas, une panne laisse la ligne`() = runBlocking<Unit> {
        val files = state()
        source.answer = { ComposerFileCopy.Unreachable }
        assertThat(files.copy(ALL.first())).isEqualTo(ComposerFileCopy.Unreachable)
        assertThat(files.ids()).hasSize(3)
        source.answer = { ComposerFileCopy.Gone }
        assertThat(files.copy(ALL.first())).isEqualTo(ComposerFileCopy.Gone)
        assertThat(files.ids()).containsExactly("note", "photos")
        clock += 180_000
        files.refresh()
        assertThat(files.ids()).containsExactly("note", "photos")
    }

    @Test
    fun `une seule préparation à la fois, dite sur sa ligne`() = runBlocking<Unit> {
        val files = state()
        val gate = CompletableDeferred<ComposerFileCopy>()
        source.answer = { gate.await() }
        val first = async(start = CoroutineStart.UNDISPATCHED) { files.copy(ALL[0]) }
        assertThat(files.preparing).isEqualTo("contrat")
        assertThat(files.copy(ALL[1])).isNull()
        gate.complete(ComposerFileCopy.Unreachable)
        assertThat(first.await()).isEqualTo(ComposerFileCopy.Unreachable)
        assertThat(files.preparing).isNull()
    }

    @Test
    fun `verrouiller une conversation retire ses fichiers de la liste montrée, la déverrouiller les rend`() = runBlocking<Unit> {
        source.files = ALL + file("secret", "Secret.pdf").copy(conversationId = "secrete")
        val files = state()
        assertThat(files.ids()).contains("secret")
        files.follow {
            source.locks.value = setOf("secrete")
            yield()
            assertThat(files.ids()).containsExactly("contrat", "note", "photos").inOrder()
            source.locks.value = emptySet()
            yield()
            yield()
            assertThat(files.ids()).contains("secret")
        }
    }

    private fun served(filter: ComposerFilesFilter = ComposerFilesFilter.MEDIA) = state().also { files ->
        files.choose(filter)
        runBlocking { files.shared.answer(files.ask!!) }
    }

    private fun photo(id: String, conversation: String = "c1") = file(id, "$id.jpg", "image/jpeg").copy(conversationId = conversation)

    @Test
    fun `une puce servie montre la réponse du serveur, de sa famille seulement`() {
        source.served = listOf(photo("plage"), file("pdf", "a.pdf"))
        assertThat(served().ids()).containsExactly("plage")
        assertThat(served(ComposerFilesFilter.DOCUMENTS).ids()).containsExactly("pdf")
    }

    @Test
    fun `verrouiller une conversation retire ses pièces d'une puce servie, et la redemande`() = runBlocking<Unit> {
        source.served = listOf(photo("plage"), photo("secret", "secrete"))
        val files = served()
        assertThat(files.ids()).containsExactly("plage", "secret")
        val turn = files.shared.turn
        files.follow {
            source.locks.value = setOf("secrete")
            yield()
            assertThat(files.ids()).containsExactly("plage")
            assertThat(files.shared.turn).isGreaterThan(turn)
        }
    }

    @Test
    fun `verrous pas encore lus, une puce servie attend`() = runBlocking<Unit> {
        source.served = listOf(photo("plage"))
        val files = ComposerFilesState(searches, source) { clock }
        files.choose(ComposerFilesFilter.MEDIA)
        files.shared.answer(files.ask!!)
        assertThat(files.ids()).isEmpty()
        assertThat(files.phase).isEqualTo(SharedMediaPhase.READING)
    }

    @Test
    fun `une pièce servie que la copie refuse quitte la puce`() = runBlocking<Unit> {
        source.served = listOf(photo("plage"), photo("mer", "c2"))
        val files = served()
        source.answer = { ComposerFileCopy.Gone }
        files.copy(files.found.first())
        assertThat(files.ids()).containsExactly("mer")
        source.answer = { ComposerFileCopy.Sealed }
        files.copy(files.found.first())
        assertThat(files.ids()).isEmpty()
    }

    @Test
    fun `un invité n'a pas les puces de ses conversations`() {
        source.registered = false
        assertThat(state().filters).containsExactly(ComposerFilesFilter.RECENTS, ComposerFilesFilter.PDF, ComposerFilesFilter.ARCHIVES)
        source.registered = true
        assertThat(state().filters).containsExactlyElementsIn(ComposerFilesFilter.entries.filter { it.scenes.isEmpty() }).inOrder()
        assertThat(state(scenes()).filters).containsExactlyElementsIn(ComposerFilesFilter.entries).inOrder()
        source.registered = false
        assertThat(state(scenes()).filters).containsExactly(ComposerFilesFilter.RECENTS, ComposerFilesFilter.PDF, ComposerFilesFilter.ARCHIVES)
    }

    @Test
    fun `un serveur sans mes publications retire leurs puces et ramène à Récents`() = runBlocking<Unit> {
        source.registered = true
        val memory = InMemorySceneLibraryMemory()
        fun absent() = SceneSource({ _, _, _ -> throw SceneLibraryAbsent }, SceneMediaCache(), owner = { "moi" }, memory = memory)
        val withoutScenes = ComposerFilesFilter.entries.filter { it.scenes.isEmpty() }
        val files = state(absent())
        val scenes = checkNotNull(files.scenes)
        files.choose(ComposerFilesFilter.STORIES)
        assertThat(files.chosen).isEqualTo(ComposerFilesFilter.STORIES)

        val following = launch(start = CoroutineStart.UNDISPATCHED) { scenes.follow() }
        scenes.show(files.chosen)
        yield()
        following.cancel()

        assertThat(files.filters).containsExactlyElementsIn(withoutScenes).inOrder()
        assertThat(files.chosen).isEqualTo(ComposerFilesFilter.RECENTS)
        assertThat(state(absent()).filters).containsExactlyElementsIn(withoutScenes).inOrder()
    }

    @Test
    fun `verrouiller retire la ligne sans attendre la relecture`() = runBlocking<Unit> {
        val files = state()
        files.follow {
            source.fails = true
            source.locks.value = setOf("c1")
            yield()
            assertThat(files.ids()).isEmpty()
        }
    }

    @Test
    fun `verrous pas encore lus, rien ne se montre et rien ne se conclut`() = runBlocking<Unit> {
        source.knowsLocks = false
        val files = state()
        assertThat(files.ids()).isEmpty()
        assertThat(files.isLoaded).isFalse()
        source.knowsLocks = true
        files.refresh()
        assertThat(files.ids()).hasSize(3)
        assertThat(files.isLoaded).isTrue()
    }

    @Test
    fun `une liste lue ne se montre pas avant la première réponse des verrous`() = runBlocking<Unit> {
        val files = ComposerFilesState(searches, source) { clock }
        files.refresh()
        assertThat(files.ids()).isEmpty()
        assertThat(files.isLoaded).isFalse()
        files.follow { assertThat(files.ids()).hasSize(3) }
    }

    @Test
    fun `une base qui ne se lit pas ne conclut pas qu'il n'y a aucun fichier`() = runBlocking<Unit> {
        source.fails = true
        assertThat(state().isLoaded).isFalse()
    }

    @Test
    fun `une copie refusée par un verrou retire les fichiers de la conversation, et ils reviennent une fois ouverte`() = runBlocking<Unit> {
        val files = state()
        source.answer = { ComposerFileCopy.Sealed }
        assertThat(files.copy(ALL.first())).isEqualTo(ComposerFileCopy.Sealed)
        assertThat(files.ids()).isEmpty()
        files.refresh()
        assertThat(files.ids()).hasSize(3)
    }

    private fun space(scenes: SceneSource? = scenes()) =
        ComposerFilesState(searches, source, scenes, offering = SPACE) { clock }.also { runBlocking { it.follow { it.refresh() } } }

    @Test
    fun `l'espace plein écran n'offre que ses puces et s'ouvre sur mes scènes`() {
        assertThat(space().filters).containsExactlyElementsIn(SPACE).inOrder()
        assertThat(space().chosen).isEqualTo(ComposerFilesFilter.SCENES)
        val withoutScenes = space(scenes = null)
        assertThat(withoutScenes.filters).containsExactly(ComposerFilesFilter.MEDIA, ComposerFilesFilter.AUDIOS).inOrder()
        assertThat(withoutScenes.chosen).isEqualTo(ComposerFilesFilter.MEDIA)
    }

    @Test
    fun `dans l'espace plein écran, une recherche sans résultat ne renvoie pas vers une puce absente`() {
        val files = space()
        files.choose(ComposerFilesFilter.AUDIOS)
        write("note")
        assertThat(files.outcome).isEqualTo(ComposerPanelSearchOutcome.NOTHING)
    }

    @Test
    fun `refermer le panneau rend Récents`() {
        val files = state()
        files.choose(ComposerFilesFilter.PDF)
        files.reset()
        assertThat(files.chosen).isEqualTo(ComposerFilesFilter.RECENTS)
    }

    @Test
    fun `un élément porte la place de sa pièce dans la zone, pièces d'ailleurs comptées`() {
        val joined = ComposerJoinedPieces(listOf(null, "attachment:note"), { _, _, _, _ -> }, {})
        assertThat(joined.rank("attachment:note")).isEqualTo(2)
        assertThat(joined.rank("attachment:contrat")).isNull()
    }

    @Test
    fun `un fichier se garde dans le Kernel depuis la copie que « joindre » poserait, effacée une fois lue`() = runBlocking<Unit> {
        val folder = File.createTempFile("copies", null).apply { delete(); mkdirs() }
        val copy = File(folder, "Contrat.pdf").apply { writeText("x") }
        source.answer = { ComposerFileCopy.Ready(copy) }
        val kept = mutableListOf<KernelWorkFile>()

        state().keepInKernel(ALL.first(), RuntimeEnvironment.getApplication(), address = { "content://meeshy/${it.name}" }) { kept += it }

        assertThat(kept.map { listOf(it.address, it.name, it.mimeType) }).containsExactly(listOf("content://meeshy/Contrat.pdf", "Contrat.pdf", "application/pdf"))
        assertThat(copy.exists()).isTrue()
        kept.single().release()
        assertThat(folder.exists()).isFalse()
    }

    @Test
    fun `une copie sans adresse, ou que le serveur ne sert plus, ne se garde pas`() = runBlocking<Unit> {
        val copy = File.createTempFile("copie", null)
        source.answer = { ComposerFileCopy.Ready(copy) }
        val kept = mutableListOf<KernelWorkFile>()
        val files = state()

        files.keepInKernel(ALL.first(), RuntimeEnvironment.getApplication(), address = { null }) { kept += it }
        assertThat(copy.exists()).isFalse()
        source.answer = { ComposerFileCopy.Gone }
        files.keepInKernel(ALL.first(), RuntimeEnvironment.getApplication(), address = { "content://meeshy/x" }) { kept += it }

        assertThat(kept).isEmpty()
        assertThat(files.ids()).containsExactly("note", "photos")
    }

    @Test
    fun `une pièce du plateau se garde depuis son fichier, une pièce du Kernel ou en préparation jamais`() {
        val ready = PendingAttachment("a1", PendingAttachmentType.VIDEO, "plage.mp4", localPath = "/w/plage.mp4", mimeType = "video/mp4", durationMs = 4_000)

        val file = ready.kernelWorkFile { "content://meeshy/${it.name}" }
        assertThat(listOf(file?.address, file?.name, file?.mimeType, file?.durationMs))
            .containsExactly("content://meeshy/plage.mp4", "plage.mp4", "video/mp4", 4_000L).inOrder()
        assertThat(ready.copy(localPath = null).kernelWorkFile { "content://meeshy/x" }).isNull()
        assertThat(ready.copy(held = HeldContent()).kernelWorkFile { "content://meeshy/x" }).isNull()
        assertThat(ready.kernelWorkFile { null }).isNull()
    }

    private companion object {
        fun file(id: String, name: String, mime: String = "application/pdf") =
            ShareableFile(id, "c1", "lea", "Léa", name, mime, "/f/$id", 1L, ConversationMediaKind.ofMime(mime), 0L)

        val SPACE = listOf(
            ComposerFilesFilter.SCENES, ComposerFilesFilter.STORIES, ComposerFilesFilter.POSTS, ComposerFilesFilter.MEDIA, ComposerFilesFilter.AUDIOS,
        )
        val ALL = listOf(file("contrat", "Contrat.pdf"), file("note", "Note.docx", "application/msword"), file("photos", "Photos.zip", "application/zip"))
    }
}
