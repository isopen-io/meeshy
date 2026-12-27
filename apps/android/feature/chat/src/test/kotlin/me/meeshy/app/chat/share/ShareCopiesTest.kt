package me.meeshy.app.chat.share

import com.google.common.truth.Truth.assertThat
import java.io.File
import java.nio.file.Files
import me.meeshy.sdk.media.MediaIntake
import me.meeshy.sdk.media.MediaUploadItem
import org.junit.After
import org.junit.Test

/** Les copies que montre la feuille d'envoi n'ont qu'un propriétaire (#24442). */
class ShareCopiesTest {

    private val cache = Files.createTempDirectory("share").toFile()
    private val shown = ShownCopies()

    /** Un hôte qui garde ses copies après la feuille, comme l'espace Meeshy. */
    private class Host : ShareCopies {
        val lent = mutableListOf<String>()
        override fun lend(item: MediaUploadItem) {
            lent += item.fileName
        }

        override fun giveBack(item: MediaUploadItem) {
            lent -= item.fileName
        }
    }

    @After
    fun erase() {
        cache.deleteRecursively()
    }

    private fun copy(name: String): MediaUploadItem =
        checkNotNull(MediaIntake.adopt(File(cache, name).apply { writeText(name) }, cache, name, "image/jpeg"))

    private fun copies() = MediaIntake.directory(cache).listFiles().orEmpty().size

    @Test
    fun `sans hôte qui les garde, la feuille efface ses copies en se fermant`() {
        shown.show(listOf(copy("a"), copy("b")), ShareCopies.Owned)
        shown.returnBorrowed()
        assertThat(copies()).isEqualTo(2)

        shown.returnAll()

        assertThat(copies()).isEqualTo(0)
        assertThat(shown.items).isEmpty()
    }

    @Test
    fun `les copies d'un hôte lui sont rendues sans être effacées, une seule fois`() {
        val host = Host()
        shown.show(listOf(copy("a"), copy("b")), host)
        assertThat(host.lent).containsExactly("a", "b")

        shown.returnBorrowed()
        shown.returnAll()

        assertThat(host.lent).isEmpty()
        assertThat(copies()).isEqualTo(2)
    }

    @Test
    fun `montrer une sélection plus petite rend ce qui n'y est plus, et ne redemande pas le reste`() {
        val host = Host()
        val (a, b) = copy("a") to copy("b")
        shown.show(listOf(a, b), host)
        shown.show(listOf(b), host)
        assertThat(host.lent).containsExactly("b")
        assertThat(copies()).isEqualTo(2)
    }

    @Test
    fun `une copie qu'un envoi lit encore attend la fin du dernier envoi`() {
        val host = Host()
        shown.show(listOf(copy("a")), host)
        shown.startReading()
        shown.startReading()
        shown.returnBorrowed()
        assertThat(host.lent).containsExactly("a")

        shown.stopReading()
        assertThat(host.lent).containsExactly("a")
        shown.stopReading()
        assertThat(host.lent).isEmpty()
    }
}
