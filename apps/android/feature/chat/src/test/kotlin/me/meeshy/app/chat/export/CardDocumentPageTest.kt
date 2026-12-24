package me.meeshy.app.chat.export

import android.graphics.Bitmap
import android.net.Uri
import androidx.test.core.app.ApplicationProvider
import com.google.common.truth.Truth.assertThat
import java.io.File
import kotlinx.coroutines.test.runTest
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** #26305 — la première page d'un document se peint dans l'application, et rien de ce qu'« Imager » écrit ne reste sur le disque. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class CardDocumentPageTest {

    @get:Rule
    val folder = TemporaryFolder()

    private val context get() = ApplicationProvider.getApplicationContext<android.content.Context>()

    private fun file(bytes: ByteArray): String = Uri.fromFile(folder.newFile().apply { writeBytes(bytes) }).toString()

    @Test
    fun `a text becomes a sheet of paper`() = runTest {
        val page = requireNotNull(CardDocumentPage.picture(context, file("Bonjour".toByteArray()), CardDocumentKind.TEXT))

        assertThat(page.width.toDouble() / page.height).isWithin(0.01).of(CardDocumentKind.PAGE_ASPECT)
    }

    @Test
    fun `an unreadable, empty or absent text has no page`() = runTest {
        assertThat(CardDocumentPage.picture(context, file(byteArrayOf(0x50, 0x4B, 0, 1)), CardDocumentKind.TEXT)).isNull()
        assertThat(CardDocumentPage.picture(context, file(ByteArray(0)), CardDocumentKind.TEXT)).isNull()
        assertThat(CardDocumentPage.picture(context, Uri.fromFile(File(folder.root, "absent")).toString(), CardDocumentKind.TEXT)).isNull()
    }

    @Test
    fun `a page takes the shape of its own pixels, a photo keeps the one it declared`() {
        val wide = Bitmap.createBitmap(400, 200, Bitmap.Config.ARGB_8888)
        val subject = CardSubject(
            quoted = null, reply = CardPart("Awa", ""), sentAtMillis = 0,
            media = listOf(
                CardMedia("d", CardMediaKind.IMAGE, "u", aspect = CardDocumentKind.PAGE_ASPECT, document = CardDocumentKind.PDF),
                CardMedia("p", CardMediaKind.IMAGE, "u", aspect = 1.0),
            ),
        )

        assertThat(subject.withPagesOf(mapOf("d" to wide, "p" to wide)).media.map { it.aspect }).containsExactly(2.0, 1.0).inOrder()
        assertThat(subject.withPagesOf(emptyMap())).isEqualTo(subject)
    }

    @Test
    fun `the launch sweeps what a dead process left, not the workshop that is open`() {
        val root = CardMediaFiles.root(folder.root).apply { mkdirs() }
        val dead = File(root, "dead").apply { mkdirs(); resolve("0.mp4").writeText("clair"); setLastModified(1_000) }
        val alive = File(root, "alive").apply { mkdirs(); setLastModified(9_000) }

        assertThat(CardMediaFiles.sweepOrphans(folder.root, processStartedAt = 5_000)).isEqualTo(1)
        assertThat(dead.exists()).isFalse()
        assertThat(alive.exists()).isTrue()
    }
}
