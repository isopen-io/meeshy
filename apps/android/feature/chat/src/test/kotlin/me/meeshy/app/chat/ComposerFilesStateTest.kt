package me.meeshy.app.chat

import com.google.common.truth.Truth.assertThat
import java.io.File
import java.io.IOException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.async
import kotlinx.coroutines.runBlocking
import me.meeshy.sdk.composer.ComposerFileCopy
import me.meeshy.sdk.composer.ComposerFilesSource
import me.meeshy.sdk.model.composer.ComposerFilesFilter
import me.meeshy.sdk.model.composer.ComposerPanelSearchOutcome
import me.meeshy.sdk.model.composer.ShareableFile
import me.meeshy.sdk.model.mediahub.ConversationMediaKind
import me.meeshy.ui.component.composer.ComposerDrawerTab
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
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
        override suspend fun recent(): List<ShareableFile> {
            reads++
            if (fails) throw IOException("base occupée")
            return files
        }
        override suspend fun copy(file: ShareableFile) = answer()
    }

    private val source = Files(ALL)
    private val searches = ComposerPanelSearches()
    private var clock = 1_000_000L

    private fun state() = ComposerFilesState(searches, source) { clock }.also { runBlocking { it.refresh() } }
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

    private companion object {
        fun file(id: String, name: String, mime: String = "application/pdf") =
            ShareableFile(id, "c1", "lea", "Léa", name, mime, "/f/$id", 1L, ConversationMediaKind.ofMime(mime), 0L)

        val ALL = listOf(file("contrat", "Contrat.pdf"), file("note", "Note.docx", "application/msword"), file("photos", "Photos.zip", "application/zip"))
    }
}
