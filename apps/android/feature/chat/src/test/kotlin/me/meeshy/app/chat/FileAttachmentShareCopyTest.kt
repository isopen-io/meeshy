package me.meeshy.app.chat

import android.app.DownloadManager
import android.content.Context
import android.net.Uri
import com.google.common.truth.Truth.assertThat
import java.io.ByteArrayInputStream
import java.io.File
import java.io.FileNotFoundException
import java.net.UnknownHostException
import kotlinx.coroutines.flow.toList
import kotlinx.coroutines.test.runTest
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

/** « Partager » une photo ou une vidéo (#25206) : la copie est temporaire, et le téléphone n'en garde ni fichier ni notification. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class FileAttachmentShareCopyTest {

    private val context: Context = RuntimeEnvironment.getApplication()
    private val folder = File(context.cacheDir, "shared-media")

    private fun downloader(openStream: (String) -> java.io.InputStream) = FileAttachmentDownloader(context).apply {
        this.openStream = openStream
        lend = { file -> Uri.parse("content://lent/${file.name}") }
    }

    @Test
    fun `the copy is written in the shared cache under a cleaned name, replaces the last one, and enters no download`() = runTest {
        folder.mkdirs()
        File(folder, "ancienne.jpg").writeText("x")

        val states = downloader { ByteArrayInputStream(byteArrayOf(1, 2, 3)) }
            .copyForShare("https://cdn/p1", "../../plage.jpg", "image/jpeg").toList()

        assertThat(states.first()).isEqualTo(FileAttachmentDownloadState.InProgress(progressPercent = null))
        assertThat(states.last()).isEqualTo(FileAttachmentDownloadState.Completed("content://lent/plage.jpg", "image/jpeg"))
        val kept = checkNotNull(folder.listFiles()).single()
        assertThat(kept.name).isEqualTo("plage.jpg")
        assertThat(kept.readBytes()).isEqualTo(byteArrayOf(1, 2, 3))
        assertThat(shadowOf(context.getSystemService(Context.DOWNLOAD_SERVICE) as DownloadManager).requestCount).isEqualTo(0)
    }

    @Test
    fun `without a network the failure is said and no half copy stays`() = runTest {
        val states = downloader { throw UnknownHostException("cdn") }.copyForShare("https://cdn/p1", "plage.jpg", "image/jpeg").toList()

        assertThat(states.last()).isEqualTo(FileAttachmentDownloadState.Failed(FileAttachmentDownloadFailure.NetworkError))
        assertThat(folder.listFiles().orEmpty()).isEmpty()
    }

    @Test
    fun `a server that refuses is a server failure, a piece that is gone is expired`() = runTest {
        val refused = downloader { throw FileNotFoundException("500") }.copyForShare("https://cdn/p1", "plage.jpg", "image/jpeg").toList()
        val gone = downloader { throw PieceGoneException() }.copyForShare("https://cdn/p1", "plage.jpg", "image/jpeg").toList()

        assertThat(refused.last()).isEqualTo(FileAttachmentDownloadState.Failed(FileAttachmentDownloadFailure.ServerError))
        assertThat(gone.last()).isEqualTo(FileAttachmentDownloadState.Failed(FileAttachmentDownloadFailure.Expired))
    }
}
