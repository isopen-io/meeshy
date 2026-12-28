package me.meeshy.ui.component.bubble

import android.content.Context
import android.graphics.drawable.ColorDrawable
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.test.core.app.ApplicationProvider
import coil.Coil
import coil.ImageLoader
import coil.decode.DataSource
import coil.request.SuccessResult
import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.MeeshyImageVariant
import me.meeshy.ui.component.focal.FocalMediaGrid
import me.meeshy.ui.component.focal.FocalVisual
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.After
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** #26656 — l'adresse demandée par la photo d'une bulle, compte tenu de la largeur où elle se peint. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "w411dp-h891dp-xxhdpi")
class BubblePhotoSizeTest {

    @get:Rule
    val compose = createComposeRule()

    private val asked = mutableListOf<String>()

    private val ladder = listOf(640, 1080, 1920).map {
        MeeshyImageVariant(width = it, height = it * 3 / 4, url = "https://x/v/$it.webp", size = it * 100)
    }

    private fun photo(variants: List<MeeshyImageVariant> = ladder) = BubbleImage(
        attachmentId = "a1", url = "https://x/original.jpg", thumbnailUrl = if (variants.isEmpty()) "https://x/thumb.jpg" else variants.first().url,
        width = 4000, height = 3000, sizeBytes = 4_200_000, variants = variants,
    )

    private fun show(content: @Composable () -> Unit) {
        val context = ApplicationProvider.getApplicationContext<Context>()
        Coil.setImageLoader(
            ImageLoader.Builder(context).components {
                add { chain ->
                    asked += chain.request.data.toString()
                    SuccessResult(ColorDrawable(android.graphics.Color.RED), chain.request, DataSource.NETWORK)
                }
            }.build(),
        )
        compose.setContent { MeeshyTheme { content() } }
        compose.waitForIdle()
    }

    @After
    fun resetLoader() = Coil.reset()

    @Test
    fun `une photo seule dans sa bulle demande la variante qui couvre sa case, jamais l'original`() {
        show { BubbleImageGrid(listOf(photo()), onImageClick = null, accent = Color.Blue) }

        assertThat(asked.distinct()).containsExactly("https://x/v/1080.webp")
    }

    @Test
    fun `sans variante, la photo seule de la bulle demande l'original`() {
        show { BubbleImageGrid(listOf(photo(variants = emptyList())), onImageClick = null, accent = Color.Blue) }

        assertThat(asked.distinct()).containsExactly("https://x/original.jpg")
    }

    @Test
    fun `deux photos cote a cote demandent la variante de leur case`() {
        show { BubbleImageGrid(listOf(photo(), photo().copy(attachmentId = "a2")), onImageClick = null, accent = Color.Blue) }

        assertThat(asked.distinct()).containsExactly("https://x/v/640.webp")
    }

    @Test
    fun `dans la rangee plate, une photo demande la variante qui couvre sa case`() {
        show { FocalMediaGrid(listOf(FocalVisual.Photo(photo(), 0)), BubbleCallbacks()) }
        assertThat(asked.distinct()).containsExactly("https://x/v/1080.webp")
    }

    @Test
    fun `dans la rangee plate, une photo sans variante demande sa vignette`() {
        show { FocalMediaGrid(listOf(FocalVisual.Photo(photo(variants = emptyList()), 0)), BubbleCallbacks()) }
        assertThat(asked.distinct()).containsExactly("https://x/thumb.jpg")
    }
}
