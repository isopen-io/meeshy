package me.meeshy.app.reels

import android.graphics.Color
import android.graphics.drawable.ColorDrawable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.size
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.unit.dp
import coil.Coil
import coil.ImageLoader
import coil.decode.DataSource
import coil.request.SuccessResult
import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.CompletableDeferred
import me.meeshy.sdk.model.SizedImage
import org.junit.After
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

/** #26656 — une photo de réel ne se télécharge qu'une fois : son fond flou attend qu'elle soit là. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class ReelPhotoRequestTest {

    @get:Rule
    val compose = createComposeRule()

    private val photo = SizedImage("https://cdn.test/photo.jpg")
    private val asked = mutableListOf<String>()

    @After
    fun resetLoader() = Coil.reset()

    @Test
    fun `le fond flou d'une photo ne se demande qu'une fois la photo arrivee`() {
        val arrived = CompletableDeferred<Unit>()
        Coil.setImageLoader(
            ImageLoader.Builder(RuntimeEnvironment.getApplication())
                .components {
                    add { chain ->
                        asked += chain.request.data.toString()
                        arrived.await()
                        SuccessResult(ColorDrawable(Color.RED), chain.request, DataSource.NETWORK)
                    }
                }
                .build(),
        )
        compose.setContent { Box(Modifier.size(200.dp)) { ReelPhoto(photo) } }
        compose.waitForIdle()

        assertThat(asked).containsExactly(photo.original)

        arrived.complete(Unit)
        compose.waitUntil(WAIT_MILLIS) {
            compose.waitForIdle()
            asked.size > 1
        }

        assertThat(asked.distinct()).containsExactly(photo.original)
    }

    private companion object {
        const val WAIT_MILLIS = 10_000L
    }
}
