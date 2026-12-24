package me.meeshy.sdk.composer

import com.google.common.truth.Truth.assertThat
import java.io.File
import java.io.IOException
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

/** Les fichiers déjà copiés, gardés dans une place bornée (#23090). */
class ComposerCopyShelfTest {
    @get:Rule val folder = TemporaryFolder()

    private var clock = 1_000_000L
    private val pieces = object : CopiedPieces {
        var list = emptyList<CopiedPiece>()
        var isFull = false

        override fun read() = list

        override fun write(pieces: List<CopiedPiece>) {
            if (isFull) throw IOException("plein")
            list = pieces
        }
    }
    private val root by lazy { File(folder.root, "shelf") }
    private val shelf by lazy { ComposerCopyShelf(root, pieces, maxBytes = 10) { clock } }

    private fun piece(id: String) = CopiedPiece(id, "c1", "m-$id")

    private fun keep(id: String, text: String) {
        clock += 10_000
        shelf.keep(piece(id), folder.newFile().apply { writeText(text) })
    }

    @Test
    fun `gardé, le fichier se relit, et l'original reste à son propriétaire`() {
        val source = folder.newFile().apply { writeText("data") }
        shelf.keep(piece("a"), source)
        assertThat(shelf.file("a")!!.readText()).isEqualTo("data")
        assertThat(source.exists()).isTrue()
    }

    @Test
    fun `la place est bornée, le moins servi part d'abord`() {
        keep("a", "aaaa")
        keep("b", "bbbb")
        clock += 10_000
        shelf.file("a")
        keep("c", "cccc")
        assertThat(shelf.file("b")).isNull()
        assertThat(listOf("a", "c").mapNotNull(shelf::file)).hasSize(2)
    }

    @Test
    fun `un fichier plus gros que la place ne vide pas le reste`() {
        keep("a", "aaaa")
        keep("gros", "x".repeat(11))
        assertThat(shelf.file("gros")).isNull()
        assertThat(shelf.file("a")).isNotNull()
    }

    @Test
    fun `un identifiant n'est jamais un chemin`() {
        keep("../../dehors", "aaaa")
        assertThat(shelf.file("../../dehors")!!.canonicalFile.parentFile).isEqualTo(root.canonicalFile)
    }

    @Test
    fun `le carnet suit les copies que la place a fait partir`() {
        keep("a", "aaaa")
        keep("b", "bbbb")
        keep("c", "cccc")
        assertThat(pieces.list.map { it.attachmentId }).containsExactly("b", "c")
    }

    @Test
    fun `sans pouvoir noter d'où elle vient, la copie ne se garde pas`() {
        pieces.isFull = true
        keep("a", "aaaa")
        assertThat(shelf.file("a")).isNull()
        assertThat(root.listFiles().orEmpty()).isEmpty()
    }

    @Test
    fun `retiré ou vidé, plus rien ne reste`() {
        keep("a", "a")
        keep("b", "b")
        shelf.remove("a")
        assertThat(shelf.file("a")).isNull()
        shelf.clear()
        assertThat(root.exists()).isFalse()
        assertThat(pieces.list).isEmpty()
    }
}
