package me.meeshy.ui.component.bubble

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.drawable.ColorDrawable
import android.view.View
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.performClick
import androidx.test.core.app.ApplicationProvider
import coil.Coil
import coil.ImageLoader
import coil.decode.DataSource
import coil.request.SuccessResult
import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.CompletableDeferred
import me.meeshy.sdk.model.AutoDownloadPolicy
import me.meeshy.sdk.model.MediaDownloadPreferences
import me.meeshy.sdk.model.NetworkCondition
import me.meeshy.ui.component.focal.FocalAttachmentBlock
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.After
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** #25952 — l'expéditeur ne voit jamais « télécharger » sur sa vidéo, et son affiche ne s'efface pas à l'accusé. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class BubbleVideoOwnCopyTest {

    @get:Rule
    val compose = createComposeRule()

    private val context = ApplicationProvider.getApplicationContext<android.content.Context>()
    private val served = "https://x/clip.mp4"
    private val size = 5 * 1_048_576
    private val fetched = mutableListOf<String>()
    private var shown by mutableStateOf(message(received()))
    private lateinit var view: View

    private enum class Row { BUBBLE, FOCAL }

    private class Store(private val onDevice: Set<String>, private val fetched: MutableList<String>) : BubbleVideoPrefetcher {
        override suspend fun prefetch(url: String): Boolean = true.also { fetched += url }
        override suspend fun isOnDevice(url: String): Boolean = url in onDevice
    }

    private fun received(id: String = "srv", thumbnail: String? = null) =
        BubbleVideo(attachmentId = id, url = served, thumbnailUrl = thumbnail, sizeBytes = size, width = 100, height = 100)

    private fun sending(thumbnail: String? = null) = BubbleVideo(
        attachmentId = "cmid", url = "file:///data/clip.mp4", thumbnailUrl = thumbnail, sizeBytes = size, width = 100, height = 100, isOnDevice = true,
    )

    private fun message(video: BubbleVideo) = BubbleContent(
        messageId = "m1", text = "", isOutgoing = true, isTranslated = false, originalText = null, senderName = null,
        showSenderName = false, isEdited = false, isDeleted = false, createdAtIso = null,
        videos = listOf(video),
        files = listOf(
            BubbleFile(attachmentId = video.attachmentId, name = "clip.mp4", sizeBytes = size, url = video.url, isVideo = true, isOnDevice = video.isOnDevice),
        ),
    )

    private fun show(
        row: Row,
        video: BubbleVideo,
        condition: NetworkCondition = NetworkCondition.GOOD_CELLULAR,
        onDevice: Set<String> = emptySet(),
        onOpen: () -> Unit = {},
    ) {
        shown = message(video)
        val callbacks = BubbleCallbacks(onFileClick = { onOpen() })
        compose.setContent {
            view = LocalView.current
            MeeshyTheme {
                CompositionLocalProvider(
                    LocalBubbleMediaAutoDownload provides
                        BubbleMediaAutoDownload(condition, MediaDownloadPreferences(video = AutoDownloadPolicy.WIFI_ONLY)),
                    LocalBubbleVideoPrefetcher provides Store(onDevice, fetched),
                ) {
                    when (row) {
                        Row.BUBBLE -> androidx.compose.foundation.layout.Column {
                            BubbleAttachmentSections(shown, Color.Black, callbacks, audioPlayback = null, accent = Color.Blue)
                        }
                        Row.FOCAL -> FocalAttachmentBlock(shown, Color.Black, callbacks, audioPlayback = null, accentColor = Color.Blue)
                    }
                }
            }
        }
        compose.waitForIdle()
    }

    private fun texts(part: String) = compose.onAllNodes(hasText(part, substring = true), useUnmergedTree = true).fetchSemanticsNodes().size

    private fun assertNothingToDownload() {
        assertThat(texts("↓")).isEqualTo(0)
        assertThat(texts("MB")).isEqualTo(0)
    }

    @After
    fun resetLoader() = Coil.reset()

    @Test
    fun `en cellulaire, sa video deja sur l'appareil n'annonce aucun telechargement dans la bulle`() {
        show(Row.BUBBLE, received(), onDevice = setOf(served))
        assertNothingToDownload()
    }

    @Test
    fun `en cellulaire, sa video deja sur l'appareil n'annonce aucun telechargement dans la rangee plate`() {
        show(Row.FOCAL, received(), onDevice = setOf(served))
        assertNothingToDownload()
    }

    @Test
    fun `a l'accuse, la video partie de la bulle reste prete avant que son fichier soit range`() {
        show(Row.BUBBLE, sending())
        shown = message(received())
        compose.waitForIdle()
        assertNothingToDownload()
    }

    @Test
    fun `a l'accuse, la video partie de la rangee plate reste prete avant que son fichier soit range`() {
        show(Row.FOCAL, sending())
        shown = message(received())
        compose.waitForIdle()
        assertNothingToDownload()
    }

    @Test
    fun `une autre video a la meme place ne passe pas pour la sienne`() {
        show(Row.FOCAL, sending())
        shown = message(received())
        compose.waitForIdle()
        shown = message(received(id = "other").copy(url = "https://x/other.mp4"))
        compose.waitForIdle()
        assertThat(texts("5.0 MB")).isEqualTo(1)
    }

    @Test
    fun `en Wi-Fi, une video deja sur l'appareil ne se retelecharge pas`() {
        show(Row.BUBBLE, received(), condition = NetworkCondition.WIFI, onDevice = setOf(served))
        assertThat(fetched).isEmpty()
    }

    @Test
    fun `en Wi-Fi, une video absente descend une fois`() {
        show(Row.BUBBLE, received(), condition = NetworkCondition.WIFI)
        assertThat(fetched).containsExactly(served)
    }

    @Test
    fun `une video recue annonce la lecture que l'appui lance, et son poids sans fleche`() {
        var opened = 0
        show(Row.BUBBLE, received(), onOpen = { opened++ })

        assertThat(texts("↓")).isEqualTo(0)
        assertThat(texts("5.0 MB")).isEqualTo(1)
        compose.onNodeWithContentDescription(context.getString(me.meeshy.ui.R.string.bubble_file_open)).performClick()
        assertThat(opened).isEqualTo(1)
    }

    private fun centerColor(): Int {
        val bitmap = Bitmap.createBitmap(view.width, view.height, Bitmap.Config.ARGB_8888)
        compose.runOnUiThread { view.draw(Canvas(bitmap)) }
        val bounds = compose.onNode(SemanticsMatcher.keyIsDefined(SemanticsProperties.ContentDescription)).fetchSemanticsNode().boundsInRoot
        return bitmap.getPixel((bounds.left + bounds.width / 4).toInt(), (bounds.top + bounds.height / 4).toInt())
    }

    private fun posters(arrival: CompletableDeferred<Unit>) {
        Coil.setImageLoader(
            ImageLoader.Builder(context).components {
                add { chain ->
                    val local = chain.request.data.toString().startsWith("file:")
                    if (!local) arrival.await()
                    val color = if (local) android.graphics.Color.RED else android.graphics.Color.BLUE
                    SuccessResult(ColorDrawable(color), chain.request, DataSource.MEMORY)
                }
            }.build(),
        )
    }

    private fun posterOutlivesTheAck(row: Row) {
        val arrival = CompletableDeferred<Unit>()
        posters(arrival)
        show(row, sending(thumbnail = "file:///data/thumb.jpg"))
        assertThat(centerColor()).isEqualTo(android.graphics.Color.RED)

        shown = message(received(thumbnail = "https://x/thumb.jpg"))
        compose.waitForIdle()
        assertThat(centerColor()).isEqualTo(android.graphics.Color.RED)

        arrival.complete(Unit)
        compose.waitForIdle()
        assertThat(centerColor()).isEqualTo(android.graphics.Color.BLUE)
    }

    @Test
    fun `l'affiche locale de la bulle reste peinte jusqu'a celle du serveur`() = posterOutlivesTheAck(Row.BUBBLE)

    @Test
    fun `l'affiche locale de la rangee plate reste peinte jusqu'a celle du serveur`() = posterOutlivesTheAck(Row.FOCAL)

    @Test
    fun `sans vignette servie, l'affiche locale reste peinte`() {
        posters(CompletableDeferred())
        show(Row.BUBBLE, sending(thumbnail = "file:///data/thumb.jpg"))
        shown = message(received())
        compose.waitForIdle()
        assertThat(centerColor()).isEqualTo(android.graphics.Color.RED)
    }

    @Test
    fun `l'affiche d'une autre video n'est jamais empruntee`() {
        posters(CompletableDeferred())
        show(Row.FOCAL, sending(thumbnail = "file:///data/thumb.jpg"))
        shown = message(received())
        compose.waitForIdle()
        shown = message(received(id = "other").copy(url = "https://x/other.mp4"))
        compose.waitForIdle()
        assertThat(centerColor()).isEqualTo(android.graphics.Color.BLACK)
    }
}
