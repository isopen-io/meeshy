package me.meeshy.app.kernel

import android.graphics.Bitmap
import android.graphics.Color
import androidx.compose.ui.graphics.asAndroidBitmap
import com.google.common.truth.Truth.assertThat
import java.io.ByteArrayOutputStream
import kotlinx.coroutines.runBlocking
import me.meeshy.core.kernel.KernelManifest
import me.meeshy.core.kernel.service.KernelCategory
import me.meeshy.core.kernel.service.KernelItemRow
import me.meeshy.core.kernel.vault.KernelEntry
import me.meeshy.core.kernel.vault.KernelLibraryState
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * Relecture de la PR #24576 — le seul site qui EFFACE les pixels d'une vignette déchiffrée. Retirer un élément n'a
 * aucun symptôme à l'écran (sa tuile est déjà partie) : sans ce témoin, une clé de cache qui cesserait d'être
 * l'identifiant de l'élément laisserait l'image en clair dans le tas sans qu'aucun gate ne rougisse.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class KernelThumbnailsTest {

    private fun png(): ByteArray {
        val bitmap = Bitmap.createBitmap(PIXELS, PIXELS, Bitmap.Config.ARGB_8888).apply { eraseColor(Color.RED) }
        return ByteArrayOutputStream().use { out ->
            bitmap.compress(Bitmap.CompressFormat.PNG, 100, out)
            out.toByteArray()
        }
    }

    private fun entry(id: String, category: KernelCategory) = KernelEntry(
        id = id,
        row = KernelItemRow(
            id = id, clientItemId = "client-$id", category = category, cipherSize = 1, partCount = 1,
            encryptedManifest = "manifest", wrappedDek = "dek", createdAt = "2026-12-18T10:00:00Z",
        ),
        manifest = KernelManifest(name = "$id.png", mimeType = "image/png", plainSize = 1, thumbnail = png()),
    )

    private val photo1 = entry("photo-1", KernelCategory.IMAGE)
    private val photo2 = entry("photo-2", KernelCategory.IMAGE)
    private val film1 = entry("film-1", KernelCategory.VIDEO)
    private val bothReadable = setOf(KernelCategory.IMAGE, KernelCategory.VIDEO)

    private fun library(vararg entries: KernelEntry, listing: Set<KernelCategory> = emptySet()) =
        KernelLibraryState(entries = entries.groupBy { it.row.category }, listing = listing)

    /** Les trois vignettes chargées, et le bitmap que chacune tient — pour lire ses pixels après coup. */
    private fun loaded(thumbnails: KernelThumbnails): Map<String, Bitmap> = runBlocking {
        listOf(photo1, photo2, film1).associate { entry ->
            entry.id to requireNotNull(thumbnails.load(entry)) { "vignette ${entry.id} non décodée" }.asAndroidBitmap()
        }
    }

    private fun Bitmap.isErased(): Boolean = getPixel(0, 0) == Color.TRANSPARENT && getPixel(PIXELS - 1, PIXELS - 1) == Color.TRANSPARENT

    private fun assertKept(thumbnails: KernelThumbnails, bitmaps: Map<String, Bitmap>, vararg ids: String) = ids.forEach { id ->
        assertThat(thumbnails.cached(id)).isNotNull()
        assertThat(bitmaps.getValue(id).getPixel(0, 0)).isEqualTo(Color.RED)
    }

    private fun assertErased(thumbnails: KernelThumbnails, bitmaps: Map<String, Bitmap>, vararg ids: String) = ids.forEach { id ->
        assertThat(thumbnails.cached(id)).isNull()
        assertThat(bitmaps.getValue(id).isErased()).isTrue()
    }

    @Test
    fun `removing an item erases its thumbnail pixels and only its own`() {
        val thumbnails = KernelThumbnails()
        val bitmaps = loaded(thumbnails)

        thumbnails.retain(bothReadable, library(photo2, film1))

        assertErased(thumbnails, bitmaps, "photo-1")
        assertKept(thumbnails, bitmaps, "photo-2", "film-1")
    }

    @Test
    fun `a folder that is no longer readable erases every thumbnail it held`() {
        val thumbnails = KernelThumbnails()
        val bitmaps = loaded(thumbnails)

        thumbnails.retain(setOf(KernelCategory.VIDEO), library(photo1, photo2, film1))

        assertErased(thumbnails, bitmaps, "photo-1", "photo-2")
        assertKept(thumbnails, bitmaps, "film-1")
    }

    @Test
    fun `a folder still listing keeps its thumbnails until its list is complete`() {
        val thumbnails = KernelThumbnails()
        val bitmaps = loaded(thumbnails)

        thumbnails.retain(bothReadable, library(film1, listing = setOf(KernelCategory.IMAGE)))

        assertKept(thumbnails, bitmaps, "photo-1", "photo-2", "film-1")
    }

    @Test
    fun `clearing erases every thumbnail`() {
        val thumbnails = KernelThumbnails()
        val bitmaps = loaded(thumbnails)

        thumbnails.clear()

        assertErased(thumbnails, bitmaps, "photo-1", "photo-2", "film-1")
    }

    private companion object {
        const val PIXELS = 8
    }
}
