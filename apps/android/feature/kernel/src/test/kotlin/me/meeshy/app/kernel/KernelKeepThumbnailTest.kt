package me.meeshy.app.kernel

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Color
import android.media.ExifInterface
import androidx.compose.ui.graphics.asAndroidBitmap
import com.google.common.truth.Truth.assertThat
import java.io.ByteArrayOutputStream
import java.io.File
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import me.meeshy.core.kernel.KernelPlainSource
import me.meeshy.core.kernel.service.KernelCategory
import org.junit.After
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** Une photo ou une vidéo ajoutée au Kernel porte sa vignette, et la tuile la montre (#24621). */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class KernelKeepThumbnailTest {
    private val appScope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    private val thumbnails = DeviceKernelKeepThumbnails { null }

    @After
    fun tearDown() = appScope.cancel()

    private fun red(width: Int, height: Int): Bitmap = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888).apply { eraseColor(Color.RED) }

    private fun jpeg(width: Int, height: Int): ByteArray =
        ByteArrayOutputStream().also { red(width, height).compress(Bitmap.CompressFormat.JPEG, 90, it) }.toByteArray()

    private fun turned(bytes: ByteArray): ByteArray {
        val file = File.createTempFile("prise", ".jpg")
        try {
            file.writeBytes(bytes)
            ExifInterface(file.path).apply {
                setAttribute(ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_ROTATE_90.toString())
                saveAttributes()
            }
            return file.readBytes()
        } finally {
            file.delete()
        }
    }

    private fun made(bytes: ByteArray, mimeType: String = "image/jpeg"): Bitmap? =
        thumbnails.make(KernelPlainSource.of(bytes), mimeType)?.let { BitmapFactory.decodeByteArray(it, 0, it.size) }

    private fun Bitmap.isRedInItsMiddle(): Boolean = getPixel(width / 2, height / 2).let { Color.red(it) > 200 && Color.green(it) < 60 && Color.blue(it) < 60 }

    @Test
    fun `la tuile montre la vignette d'une photo ajoutee`() = runBlocking<Unit> {
        val url = "https://cdn.meeshy.me/plage"
        val fetcher = MapFetcher(mapOf(url to KernelKeepFetch.Read(jpeg(1200, 600))))
        val parts = KeepParts(HostGateway(), appScope, fetcher = fetcher, thumbnails = thumbnails)
        withTimeout(5_000) { parts.coordinator.isAvailable.first { it } }

        parts.coordinator.keep(listOf(keepRequest(url, name = "plage.jpg")))
        withTimeout(5_000) { parts.navigator.navigation.first { it != null } }

        val item = checkNotNull(parts.coordinator.take()).items.single()
        val tile = KernelThumbnails().load(thumbnailEntry("plage", KernelCategory.IMAGE, item.thumbnail))
        val shown = checkNotNull(tile).asAndroidBitmap()
        assertThat(listOf(shown.width, shown.height)).containsExactly(256, 128).inOrder()
        assertThat(shown.isRedInItsMiddle()).isTrue()
    }

    @Test
    fun `une photo couchee par l'objectif donne une vignette debout`() {
        val upright = checkNotNull(made(turned(jpeg(1000, 500))))

        assertThat(listOf(upright.width, upright.height)).containsExactly(128, 256).inOrder()
    }

    @Test
    fun `une petite image n'est jamais agrandie`() {
        val small = checkNotNull(made(jpeg(40, 20)))

        assertThat(listOf(small.width, small.height)).containsExactly(40, 20).inOrder()
    }

    @Test
    fun `un portrait tient dans quatre-vingt-seize pixels, et ne vient que d'une image`() {
        val face = checkNotNull(thumbnails.portrait(KernelPlainSource.of(jpeg(800, 400)), "image/jpeg")).let { BitmapFactory.decodeByteArray(it, 0, it.size) }

        assertThat(listOf(face.width, face.height)).containsExactly(96, 48).inOrder()
        assertThat(face.isRedInItsMiddle()).isTrue()
        assertThat(DeviceKernelKeepThumbnails { red(512, 256) }.portrait(KernelPlainSource.of(ByteArray(8)), "video/mp4")).isNull()
        assertThat(thumbnails.portrait(KernelPlainSource.of(byteArrayOf(1, 2, 3)), "image/jpeg")).isNull()
    }

    @Test
    fun `une video porte sa premiere image, et ses pixels s'effacent`() {
        val frame = red(512, 256)

        val poster = DeviceKernelKeepThumbnails { frame }.make(KernelPlainSource.of(ByteArray(8)), "video/mp4")

        val shown = checkNotNull(poster).let { BitmapFactory.decodeByteArray(it, 0, it.size) }
        assertThat(listOf(shown.width, shown.height)).containsExactly(256, 128).inOrder()
        assertThat(shown.isRedInItsMiddle()).isTrue()
        assertThat(frame.isErased()).isTrue()
    }

    @Test
    fun `ce qui ne se decode pas se garde sans vignette`() {
        assertThat(thumbnails.make(KernelPlainSource.of(byteArrayOf(1, 2, 3)), "image/jpeg")).isNull()
        assertThat(thumbnails.make(KernelPlainSource.of(jpeg(40, 20)), "application/pdf")).isNull()
        assertThat(DeviceKernelKeepThumbnails { throw IllegalArgumentException("codec") }.make(KernelPlainSource.of(ByteArray(8)), "video/mp4")).isNull()
        assertThat(DeviceKernelKeepThumbnails { throw OutOfMemoryError("tas") }.make(KernelPlainSource.of(ByteArray(8)), "video/mp4")).isNull()
    }
}
