package me.meeshy.app.chat.share

import android.graphics.Bitmap
import android.graphics.Color
import android.media.ExifInterface
import android.net.Uri
import androidx.compose.ui.graphics.ImageBitmap
import com.google.common.truth.Truth.assertThat
import java.io.File
import kotlinx.coroutines.runBlocking
import me.meeshy.sdk.model.share.SharePieceKind
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import org.robolectric.shadows.ShadowMediaMetadataRetriever

/** #26812 — la vignette d'une pièce se lit à l'adresse que l'autre app a remise, réduite et debout. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [33])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class ShareThumbnailDecodingTest {
    private val context = RuntimeEnvironment.getApplication()

    private fun photo(orientation: Int): File = File.createTempFile("shot", ".jpg").apply {
        deleteOnExit()
        val bitmap = Bitmap.createBitmap(400, 200, Bitmap.Config.ARGB_8888).apply { eraseColor(Color.RED) }
        outputStream().use { bitmap.compress(Bitmap.CompressFormat.JPEG, 90, it) }
        ExifInterface(path).apply {
            setAttribute(ExifInterface.TAG_ORIENTATION, orientation.toString())
            saveAttributes()
        }
    }

    private fun fromAnotherApp(name: String, file: File): Uri = Uri.parse("content://com.example.gallery/$name").also { address ->
        shadowOf(context.contentResolver).registerInputStreamSupplier(address) { file.inputStream() }
    }

    private fun load(address: Uri, kind: SharePieceKind): ImageBitmap? = runBlocking { ShareThumbnailDecoder.load(context, address, kind, 160) }

    @Test
    fun `a photo still held by the other app is shown reduced`() {
        val thumbnail = load(fromAnotherApp("plate", photo(ExifInterface.ORIENTATION_NORMAL)), SharePieceKind.IMAGE)

        assertThat(thumbnail!!.width to thumbnail.height).isEqualTo(200 to 100)
    }

    @Test
    fun `a camera photo tagged rotate 90 is shown upright, from its address as from its copy`() {
        val shot = photo(ExifInterface.ORIENTATION_ROTATE_90)

        listOf(fromAnotherApp("debout", shot), Uri.fromFile(shot)).forEach { address ->
            val thumbnail = load(address, SharePieceKind.IMAGE)
            assertThat(thumbnail!!.width to thumbnail.height).isEqualTo(100 to 200)
        }
    }

    @Test
    fun `a video still held by the other app shows its first frame`() {
        val address = Uri.parse("content://com.example.gallery/clip.mp4")
        ShadowMediaMetadataRetriever.addFrame(context, address, 0L, Bitmap.createBitmap(320, 180, Bitmap.Config.ARGB_8888))

        assertThat(load(address, SharePieceKind.VIDEO)!!.width).isEqualTo(320)
    }

    @Test
    fun `an unreadable photo and a document keep their glyph`() {
        val broken = File.createTempFile("broken", ".jpg").apply { writeBytes(byteArrayOf(1, 2, 3)); deleteOnExit() }

        assertThat(load(Uri.fromFile(broken), SharePieceKind.IMAGE)).isNull()
        assertThat(load(Uri.fromFile(broken), SharePieceKind.FILE)).isNull()
    }
}
