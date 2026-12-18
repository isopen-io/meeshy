package me.meeshy.app.kernel

import android.graphics.Bitmap
import com.google.common.truth.Truth.assertThat
import me.meeshy.core.kernel.service.KernelCategory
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

    private val photo1 = thumbnailEntry("photo-1", KernelCategory.IMAGE)
    private val photo2 = thumbnailEntry("photo-2", KernelCategory.IMAGE)
    private val film1 = thumbnailEntry("film-1", KernelCategory.VIDEO)
    private val bothReadable = setOf(KernelCategory.IMAGE, KernelCategory.VIDEO)

    /** Les trois vignettes chargées, et le bitmap que chacune tient — pour lire ses pixels après coup. */
    private fun loaded(thumbnails: KernelThumbnails): Map<String, Bitmap> = thumbnails.loadedBitmaps(photo1, photo2, film1)

    private fun assertKept(thumbnails: KernelThumbnails, bitmaps: Map<String, Bitmap>, vararg ids: String) = ids.forEach { id ->
        assertThat(thumbnails.cached(id)).isNotNull()
        assertThat(bitmaps.getValue(id).isIntact()).isTrue()
    }

    private fun assertErased(thumbnails: KernelThumbnails, bitmaps: Map<String, Bitmap>, vararg ids: String) = ids.forEach { id ->
        assertThat(thumbnails.cached(id)).isNull()
        assertThat(bitmaps.getValue(id).isErased()).isTrue()
    }

    @Test
    fun `removing an item erases its thumbnail pixels and only its own`() {
        val thumbnails = KernelThumbnails()
        val bitmaps = loaded(thumbnails)

        thumbnails.retain(bothReadable, thumbnailLibrary(photo2, film1))

        assertErased(thumbnails, bitmaps, "photo-1")
        assertKept(thumbnails, bitmaps, "photo-2", "film-1")
    }

    @Test
    fun `a folder that is no longer readable erases every thumbnail it held`() {
        val thumbnails = KernelThumbnails()
        val bitmaps = loaded(thumbnails)

        thumbnails.retain(setOf(KernelCategory.VIDEO), thumbnailLibrary(photo1, photo2, film1))

        assertErased(thumbnails, bitmaps, "photo-1", "photo-2")
        assertKept(thumbnails, bitmaps, "film-1")
    }

    @Test
    fun `a folder still listing keeps its thumbnails until its list is complete`() {
        val thumbnails = KernelThumbnails()
        val bitmaps = loaded(thumbnails)

        thumbnails.retain(bothReadable, thumbnailLibrary(film1, listing = setOf(KernelCategory.IMAGE)))

        assertKept(thumbnails, bitmaps, "photo-1", "photo-2", "film-1")
    }

    @Test
    fun `clearing erases every thumbnail`() {
        val thumbnails = KernelThumbnails()
        val bitmaps = loaded(thumbnails)

        thumbnails.clear()

        assertErased(thumbnails, bitmaps, "photo-1", "photo-2", "film-1")
    }
}
