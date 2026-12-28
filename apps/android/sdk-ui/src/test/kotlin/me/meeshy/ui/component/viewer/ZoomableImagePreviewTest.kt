package me.meeshy.ui.component.viewer

import android.content.Context
import android.graphics.Bitmap
import android.graphics.drawable.ColorDrawable
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithText
import androidx.test.core.app.ApplicationProvider
import coil.Coil
import coil.ImageLoader
import coil.decode.DataSource
import coil.disk.DiskCache
import coil.memory.MemoryCache
import coil.request.ErrorResult
import coil.request.SuccessResult
import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.mediacache.MediaCacheCategory
import me.meeshy.ui.R
import me.meeshy.ui.component.media.CoilUploadedImageCache
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.After
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import java.io.IOException
import java.nio.file.Files

/** #26656 — une photo déjà vue dans sa bulle reste visible en plein écran quand son original n'arrive pas, même après un redémarrage. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class ZoomableImagePreviewTest {

    @get:Rule
    val compose = createComposeRule()

    private val context: Context = ApplicationProvider.getApplicationContext()
    private val original = "https://x/original.jpg"
    private val previews = listOf("https://x/v/1080.webp", "https://x/v/640.webp")
    private val asked = mutableListOf<String>()
    private val askedOnNetwork = mutableSetOf<String>()

    private fun showWithoutOriginal(inMemory: List<String> = emptyList(), onDisk: List<String> = emptyList(), unreadable: List<String> = emptyList()) {
        val loader = ImageLoader.Builder(context)
            .memoryCache { MemoryCache.Builder(context).maxSizeBytes(MEMORY_BYTES).build() }
            .diskCache { DiskCache.Builder().directory(Files.createTempDirectory("image_cache").toFile()).build() }
            .components {
                add { chain ->
                    val address = chain.request.data.toString()
                    asked += address
                    if (chain.request.networkCachePolicy.readEnabled) askedOnNetwork += address
                    if (address == original || address in unreadable) ErrorResult(null, chain.request, IOException("aucun réseau en test"))
                    else SuccessResult(ColorDrawable(android.graphics.Color.RED), chain.request, DataSource.MEMORY_CACHE)
                }
            }
            .build()
        inMemory.forEach { loader.memoryCache?.set(MemoryCache.Key(it), MemoryCache.Value(Bitmap.createBitmap(64, 64, Bitmap.Config.ARGB_8888))) }
        onDisk.forEach { url ->
            val file = byteArrayOf(1, 2, 3)
            assertThat(CoilUploadedImageCache { loader }.adopt(MediaCacheCategory.IMAGES, url, file.size.toLong()) { file.inputStream() }).isTrue()
        }
        Coil.setImageLoader(loader)
        compose.setContent {
            MeeshyTheme {
                ZoomableImagePage(
                    url = original,
                    thumbnailUrl = null,
                    altText = null,
                    isActive = true,
                    onZoomChanged = {},
                    onTap = {},
                    onDragProgress = {},
                    onDismiss = {},
                    previews = previews,
                )
            }
        }
        compose.waitForIdle()
    }

    private val unavailable get() = compose.onNodeWithText(context.getString(R.string.viewer_media_unavailable))

    /** Le disque se lit hors du fil principal : le témoin attend sa réponse. */
    private fun awaitRequest(address: String) {
        compose.waitUntil(WAIT_MILLIS) {
            compose.waitForIdle()
            address in asked
        }
        compose.waitForIdle()
    }

    private fun awaitUnavailable() {
        val label = context.getString(R.string.viewer_media_unavailable)
        compose.waitUntil(WAIT_MILLIS) { compose.onAllNodesWithText(label).fetchSemanticsNodes().isNotEmpty() }
        unavailable.assertExists()
    }

    @After
    fun resetLoader() = Coil.reset()

    @Test
    fun `la variante que la bulle montrait reste a l'ecran quand l'original n'arrive pas`() {
        showWithoutOriginal(inMemory = previews)

        unavailable.assertDoesNotExist()
        assertThat(asked.distinct()).containsExactly(original, previews.first()).inOrder()
    }

    @Test
    fun `une photo vue lors d'une session passee se revoit hors ligne, relue du disque`() {
        val seen = previews.last()
        showWithoutOriginal(onDisk = listOf(seen))

        awaitRequest(seen)

        unavailable.assertDoesNotExist()
        assertThat(asked.distinct()).containsExactly(original, seen).inOrder()
        assertThat(askedOnNetwork).containsExactly(original)
    }

    @Test
    fun `une variante illisible en memoire cede la place a celle que le disque tient`() {
        showWithoutOriginal(inMemory = listOf(previews.first()), onDisk = listOf(previews.last()), unreadable = listOf(previews.first()))

        awaitRequest(previews.last())

        unavailable.assertDoesNotExist()
        assertThat(asked.distinct()).containsExactly(original, previews.first(), previews.last()).inOrder()
        assertThat(asked.lastIndexOf(original)).isLessThan(asked.indexOf(previews.first()))
    }

    @Test
    fun `aucune forme lisible sur l'appareil, l'echec se dit au lieu d'une page noire`() {
        showWithoutOriginal(inMemory = previews, onDisk = previews, unreadable = previews)

        awaitUnavailable()
    }

    @Test
    fun `sans aucune forme sur l'appareil, l'echec se dit et rien d'autre ne se telecharge`() {
        showWithoutOriginal(inMemory = emptyList())

        awaitUnavailable()
        assertThat(asked.distinct()).containsExactly(original)
    }

    private companion object {
        const val MEMORY_BYTES = 8 * 1024 * 1024
        const val WAIT_MILLIS = 10_000L
    }
}
