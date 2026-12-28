package me.meeshy.ui.component.viewer

import android.content.Context
import android.graphics.Bitmap
import android.graphics.drawable.ColorDrawable
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.test.core.app.ApplicationProvider
import coil.Coil
import coil.ImageLoader
import coil.decode.DataSource
import coil.memory.MemoryCache
import coil.request.ErrorResult
import coil.request.SuccessResult
import com.google.common.truth.Truth.assertThat
import me.meeshy.ui.R
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.After
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import java.io.IOException

/** #26656 — une photo que la bulle montrait reste visible en plein écran quand son original n'arrive pas. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class ZoomableImagePreviewTest {

    @get:Rule
    val compose = createComposeRule()

    private val context: Context = ApplicationProvider.getApplicationContext()
    private val original = "https://x/original.jpg"
    private val previews = listOf("https://x/v/1080.webp", "https://x/v/640.webp")
    private val asked = mutableListOf<String>()

    private fun showWithoutOriginal(inMemory: List<String>) {
        val loader = ImageLoader.Builder(context)
            .memoryCache { MemoryCache.Builder(context).maxSizeBytes(MEMORY_BYTES).build() }
            .components {
                add { chain ->
                    val address = chain.request.data.toString()
                    asked += address
                    if (address == original) ErrorResult(null, chain.request, IOException("aucun réseau en test"))
                    else SuccessResult(ColorDrawable(android.graphics.Color.RED), chain.request, DataSource.MEMORY_CACHE)
                }
            }
            .build()
        inMemory.forEach { loader.memoryCache?.set(MemoryCache.Key(it), MemoryCache.Value(Bitmap.createBitmap(64, 64, Bitmap.Config.ARGB_8888))) }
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

    @After
    fun resetLoader() = Coil.reset()

    @Test
    fun `la variante que la bulle montrait reste a l'ecran quand l'original n'arrive pas`() {
        showWithoutOriginal(inMemory = previews)

        unavailable.assertDoesNotExist()
        assertThat(asked.distinct()).containsExactly(original, previews.first()).inOrder()
    }

    @Test
    fun `sans aucune forme sur l'appareil, l'echec se dit et rien d'autre ne se telecharge`() {
        showWithoutOriginal(inMemory = emptyList())

        unavailable.assertExists()
        assertThat(asked.distinct()).containsExactly(original)
    }

    private companion object {
        const val MEMORY_BYTES = 8 * 1024 * 1024
    }
}
