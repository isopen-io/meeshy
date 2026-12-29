package me.meeshy.sdk.composer

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Color
import android.media.ExifInterface
import android.media.MediaMetadataRetriever
import com.google.common.truth.Truth.assertThat
import java.io.File
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.model.composer.PendingAttachmentType
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import org.robolectric.shadows.ShadowMediaMetadataRetriever
import org.robolectric.shadows.util.DataSource

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [33])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class AttachmentThumbnailerTest {

    private fun thumbnailer() = AttachmentThumbnailer(UnconfinedTestDispatcher())

    private fun tempDir(): File = File.createTempFile("thumbs", "").apply { delete(); mkdirs() }

    @Test
    fun `an image gets a thumbnail with its dimensions`() = runTest {
        val file = File.createTempFile("pic", ".png")
        val bitmap = Bitmap.createBitmap(40, 20, Bitmap.Config.ARGB_8888).apply { eraseColor(Color.RED) }
        file.outputStream().use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }

        val result = thumbnailer().thumbnail(file, PendingAttachmentType.IMAGE, tempDir(), "t1")

        assertThat(result).isNotNull()
        assertThat(result!!.width).isEqualTo(40)
        assertThat(result.height).isEqualTo(20)
        assertThat(File(result.thumbnailPath!!).exists()).isTrue()
    }

    @Test
    fun `a camera photo tagged rotate 90 gets an upright thumbnail and swapped dimensions`() = runTest {
        val file = File.createTempFile("shot", ".jpg")
        val bitmap = Bitmap.createBitmap(40, 20, Bitmap.Config.ARGB_8888).apply { eraseColor(Color.RED) }
        file.outputStream().use { bitmap.compress(Bitmap.CompressFormat.JPEG, 90, it) }
        ExifInterface(file.path).apply {
            setAttribute(ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_ROTATE_90.toString())
            saveAttributes()
        }

        val result = thumbnailer().thumbnail(file, PendingAttachmentType.IMAGE, tempDir(), "t6")

        assertThat(result!!.width).isEqualTo(20)
        assertThat(result.height).isEqualTo(40)
        val thumb = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeFile(result.thumbnailPath, thumb)
        assertThat(thumb.outWidth).isEqualTo(20)
        assertThat(thumb.outHeight).isEqualTo(40)
    }

    @Test
    fun `an unreadable image yields no thumbnail`() = runTest {
        val file = File.createTempFile("broken", ".png").apply { writeBytes(byteArrayOf(1, 2, 3)) }

        assertThat(thumbnailer().thumbnail(file, PendingAttachmentType.IMAGE, tempDir(), "t2")).isNull()
    }

    @Test
    fun `a video or audio that cannot be decoded yields no thumbnail`() = runTest {
        val file = File.createTempFile("broken", ".mp4").apply { writeBytes(byteArrayOf(1, 2, 3)) }

        assertThat(thumbnailer().thumbnail(file, PendingAttachmentType.VIDEO, tempDir(), "t3")).isNull()
        assertThat(thumbnailer().thumbnail(file, PendingAttachmentType.AUDIO, tempDir(), "t4")).isNull()
    }

    @Test
    fun `the poster of a large video is read reduced and keeps the dimensions of the video`() = runTest {
        val file = File.createTempFile("clip", ".mp4")
        ShadowMediaMetadataRetriever.addMetadata(file.path, MediaMetadataRetriever.METADATA_KEY_VIDEO_WIDTH, "3840")
        ShadowMediaMetadataRetriever.addMetadata(file.path, MediaMetadataRetriever.METADATA_KEY_VIDEO_HEIGHT, "2160")
        ShadowMediaMetadataRetriever.addScaledFrame(DataSource.toDataSource(file.path), 0L, 512, 512, Bitmap.createBitmap(512, 288, Bitmap.Config.ARGB_8888))

        val result = thumbnailer().thumbnail(file, PendingAttachmentType.VIDEO, tempDir(), "t7")

        val poster = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeFile(result!!.thumbnailPath, poster)
        assertThat(poster.outWidth).isEqualTo(512)
        assertThat(result.width).isEqualTo(3840)
        assertThat(result.height).isEqualTo(2160)
    }

    @Test
    fun `a video whose reduced frame cannot be read still gets the poster of its whole frame`() = runTest {
        val file = File.createTempFile("clip", ".mp4")
        ShadowMediaMetadataRetriever.addFrame(file.path, 0L, Bitmap.createBitmap(1024, 512, Bitmap.Config.ARGB_8888))

        val result = thumbnailer().thumbnail(file, PendingAttachmentType.VIDEO, tempDir(), "t8")

        val poster = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeFile(result!!.thumbnailPath, poster)
        assertThat(poster.outWidth to poster.outHeight).isEqualTo(512 to 256)
    }

    @Test
    fun `a generic file has no thumbnail`() = runTest {
        val file = File.createTempFile("doc", ".pdf")

        assertThat(thumbnailer().thumbnail(file, PendingAttachmentType.FILE, tempDir(), "t5")).isNull()
    }
}
