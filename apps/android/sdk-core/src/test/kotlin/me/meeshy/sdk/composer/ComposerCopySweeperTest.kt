package me.meeshy.sdk.composer

import com.google.common.truth.Truth.assertThat
import java.io.File
import java.io.IOException
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runTest
import me.meeshy.core.crypto.primitives.StreamingSeal
import me.meeshy.sdk.cache.SealedDocumentStore
import me.meeshy.sdk.lock.ConversationSeal
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

/** Les copies gardées partent avec le verrou de leur conversation et la suppression de leur message (#26286). */
@OptIn(ExperimentalCoroutinesApi::class)
class ComposerCopySweeperTest {
    @get:Rule val folder = TemporaryFolder()

    private val key = StreamingSeal.ephemeral()
    private val root by lazy { File(folder.root, "shelf") }
    private val shelf by lazy { shelf() }
    private val locked = MutableStateFlow(emptySet<String>())
    private val writes = MutableSharedFlow<Unit>(extraBufferCapacity = 8)
    private var seals: (String) -> ConversationSeal = { if (it in locked.value) ConversationSeal.LOCKED else ConversationSeal.OPEN }
    private var deleted: suspend (List<String>) -> List<String> = { emptyList() }

    private fun shelf(seal: StreamingSeal = key) =
        ComposerCopyShelf(root, SealedCopiedPieces(SealedDocumentStore(File(folder.root, "docs"), "t", SealedCopiedPieces.POLICY, { seal })))

    private fun keep(id: String, conversation: String = "c1", message: String = "m-$id") =
        shelf.keep(CopiedPiece(id, conversation, message), folder.newFile().apply { writeText("data") })

    private fun left() = shelf.kept().map { it.attachmentId }

    private fun files() = root.listFiles().orEmpty().size

    private fun sweeping(body: suspend TestScope.() -> Unit) = runTest(UnconfinedTestDispatcher()) {
        ComposerCopySweeper(shelf, locked, writes, { seals(it) }, { deleted(it) }).launchIn(backgroundScope)
        body()
    }

    @Test
    fun `verrouillée, une conversation emporte ses copies et laisse celles des autres`() {
        keep("a", "secrete")
        keep("b", "c2")
        sweeping {
            assertThat(left()).containsExactly("a", "b")
            locked.value = setOf("secrete")
            assertThat(left()).containsExactly("b")
            assertThat(files()).isEqualTo(1)
        }
    }

    @Test
    fun `déjà verrouillée au démarrage, ses copies partent au premier passage`() {
        keep("a", "secrete")
        locked.value = setOf("secrete")
        sweeping { assertThat(files()).isEqualTo(0) }
    }

    @Test
    fun `un verrou illisible ne laisse aucune copie`() {
        keep("a")
        seals = { ConversationSeal.UNKNOWN }
        sweeping { assertThat(files()).isEqualTo(0) }
    }

    @Test
    fun `un message supprimé emporte sa copie et laisse les autres`() {
        keep("a", message = "m1")
        keep("b", message = "m2")
        sweeping {
            deleted = { ids -> ids.filter { it == "m1" } }
            writes.emit(Unit)
            assertThat(left()).containsExactly("b")
            assertThat(files()).isEqualTo(1)
        }
    }

    @Test
    fun `une rafale d'écritures se balaie une fois par seconde, sans perdre la dernière`() {
        keep("a", message = "m1")
        var reads = 0
        sweeping {
            deleted = { reads++; emptyList() }
            repeat(5) { writes.emit(Unit) }
            assertThat(reads).isEqualTo(1)
            deleted = { reads++; listOf("m1") }
            advanceTimeBy(1_001)
            assertThat(reads).isEqualTo(2)
            assertThat(left()).isEmpty()
        }
    }

    @Test
    fun `une lecture en panne n'arrête pas les balayages suivants`() {
        keep("a", message = "m1")
        sweeping {
            deleted = { throw IOException("base") }
            writes.emit(Unit)
            advanceTimeBy(1_001)
            deleted = { listOf("m1") }
            writes.emit(Unit)
            assertThat(left()).isEmpty()
        }
    }

    @Test
    fun `sur le disque, ni la conversation, ni le message, ni la pièce ne se lisent`() {
        keep("piece-lisible", "conversation-lisible", "message-lisible")
        val disk = folder.root.walkTopDown().filter { it.isFile }.joinToString { it.path.removePrefix(folder.root.path) + it.readText(Charsets.ISO_8859_1) }
        assertThat(disk).doesNotContain("lisible")
    }

    @Test
    fun `relancée, l'app retrouve ses copies et sait encore d'où elles viennent`() {
        keep("a", "c9", "m9")
        assertThat(shelf().kept()).containsExactly(CopiedPiece("a", "c9", "m9"))
        assertThat(shelf().file("a")).isNotNull()
    }

    @Test
    fun `un carnet illisible efface les copies dont on ne sait plus l'origine`() {
        keep("a")
        assertThat(shelf(StreamingSeal.ephemeral()).file("a")).isNull()
        assertThat(files()).isEqualTo(0)
    }

    @Test
    fun `coffre pas encore ouvert au démarrage, rien n'est servi, tout s'efface, puis l'étagère resert`() {
        keep("a")
        var isOpen = false
        val early = ComposerCopyShelf(
            root,
            SealedCopiedPieces(SealedDocumentStore(File(folder.root, "docs"), "t", SealedCopiedPieces.POLICY, { check(isOpen) { "coffre fermé" }; key })),
        )
        assertThat(early.file("a")).isNull()
        assertThat(files()).isEqualTo(0)
        early.keep(CopiedPiece("b", "c1", "m-b"), folder.newFile().apply { writeText("data") })
        assertThat(files()).isEqualTo(0)

        isOpen = true
        assertThat(early.file("a")).isNull()
        early.keep(CopiedPiece("b", "c1", "m-b"), folder.newFile().apply { writeText("data") })
        assertThat(early.file("b")!!.readText()).isEqualTo("data")
    }
}
