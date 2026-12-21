package me.meeshy.app.kernel

import android.graphics.Bitmap
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.junit4.createComposeRule
import com.google.common.truth.Truth.assertThat
import me.meeshy.core.kernel.service.KernelCategory
import me.meeshy.core.kernel.vault.KernelLibraryState
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * Relecture de la PR #24576 — le BRANCHEMENT qui fait partir une vignette, pas la loi ni la classe (gardées par
 * `KernelThumbnailLawTest` et [KernelThumbnailsTest]). [KernelThumbnailRetention] est le seul site qui relie l'état
 * publié du coffre à l'éviction : qu'une de ses clés tombe, et la vignette d'une photo retirée reste en clair dans le
 * tas jusqu'à la sortie, sans aucun symptôme à l'écran. Chaque témoin change UNE entrée et attend l'effacement.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class KernelThumbnailRetentionTest {

    @get:Rule val compose = createComposeRule()

    private val photo1 = thumbnailEntry("photo-1", KernelCategory.IMAGE)
    private val photo2 = thumbnailEntry("photo-2", KernelCategory.IMAGE)
    private val film1 = thumbnailEntry("film-1", KernelCategory.VIDEO)
    private val bothReadable = setOf(KernelCategory.IMAGE, KernelCategory.VIDEO)

    /** Ce que l'écran du Kernel remet au branchement, piloté par le témoin. */
    private class Host(thumbnails: KernelThumbnails, library: KernelLibraryState, readable: Set<KernelCategory>) {
        var thumbnails by mutableStateOf(thumbnails)
        var library by mutableStateOf(library)
        var readable by mutableStateOf(readable)
        var shown by mutableStateOf(true)
    }

    private fun mount(host: Host) {
        compose.setContent {
            if (host.shown) KernelThumbnailRetention(host.thumbnails, host.readable, host.library)
        }
        compose.waitForIdle()
    }

    /**
     * Une écriture faite HORS composition n'atteint le recomposeur qu'au repos du fil principal : sous Robolectric,
     * `waitUntil` seul avance l'horloge sans jamais l'y laisser, et l'effet ne se relance pas (run 50351846369).
     */
    private fun settle(condition: () -> Boolean) = compose.waitUntil(timeoutMillis = 5_000) {
        compose.waitForIdle()
        condition()
    }

    private fun gone(thumbnails: KernelThumbnails, bitmaps: Map<String, Bitmap>, vararg ids: String): Boolean =
        ids.all { id -> thumbnails.cached(id) == null && bitmaps.getValue(id).isErased() }

    private fun assertServed(thumbnails: KernelThumbnails, bitmaps: Map<String, Bitmap>, vararg ids: String) = ids.forEach { id ->
        assertThat(thumbnails.cached(id)).isNotNull()
        assertThat(bitmaps.getValue(id).isIntact()).isTrue()
    }

    @Test
    fun `an item the library no longer holds loses its thumbnail and the others stay served`() {
        val thumbnails = KernelThumbnails()
        val bitmaps = thumbnails.loadedBitmaps(photo1, photo2)
        val host = Host(thumbnails, thumbnailLibrary(photo1, photo2), bothReadable)
        mount(host)
        assertServed(thumbnails, bitmaps, "photo-1", "photo-2")

        compose.runOnIdle { host.library = thumbnailLibrary(photo2) }

        settle { gone(thumbnails, bitmaps, "photo-1") }
        assertServed(thumbnails, bitmaps, "photo-2")
    }

    @Test
    fun `a folder that closes loses its thumbnails and the open one keeps its own`() {
        val thumbnails = KernelThumbnails()
        val bitmaps = thumbnails.loadedBitmaps(photo1, film1)
        val host = Host(thumbnails, thumbnailLibrary(photo1, film1), bothReadable)
        mount(host)

        compose.runOnIdle { host.readable = setOf(KernelCategory.VIDEO) }

        settle { gone(thumbnails, bitmaps, "photo-1") }
        assertServed(thumbnails, bitmaps, "film-1")
    }

    @Test
    fun `a new opening erases every thumbnail of the previous one`() {
        val previous = KernelThumbnails()
        val bitmaps = previous.loadedBitmaps(photo1, film1)
        val host = Host(previous, thumbnailLibrary(photo1, film1), bothReadable)
        mount(host)

        compose.runOnIdle { host.thumbnails = KernelThumbnails() }

        settle { gone(previous, bitmaps, "photo-1", "film-1") }
    }

    @Test
    fun `leaving the screen erases every thumbnail`() {
        val thumbnails = KernelThumbnails()
        val bitmaps = thumbnails.loadedBitmaps(photo1, film1)
        val host = Host(thumbnails, thumbnailLibrary(photo1, film1), bothReadable)
        mount(host)

        compose.runOnIdle { host.shown = false }

        settle { gone(thumbnails, bitmaps, "photo-1", "film-1") }
    }
}
