package me.meeshy.app.chat

import android.app.DownloadManager
import android.content.Context
import android.net.Uri
import com.google.common.truth.Truth.assertThat
import java.io.ByteArrayInputStream
import java.io.File
import kotlinx.coroutines.flow.toList
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import me.meeshy.sdk.media.CachedMedia
import me.meeshy.sdk.media.CachedMediaSource
import me.meeshy.sdk.media.LocalMediaCaches
import me.meeshy.sdk.model.mediacache.MediaCacheCategory
import org.junit.After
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

    private val rig = FileTransferRig(context.cacheDir)
    private val downloader = FileAttachmentDownloader(context, rig.media).apply {
        lend = { _, name -> Uri.parse("content://lent/$name") }
    }

    @After
    fun tearDown() {
        LocalMediaCaches.source = null
        rig.close()
    }

    private fun share(url: String, name: String = "plage.jpg") = runBlocking {
        withTimeout(15_000) { downloader.copyForShare(url, name, "image/jpeg").toList() }
    }

    @Test
    fun `the copy is written in the shared cache under a cleaned name, replaces the last one, and enters no download`() {
        folder.mkdirs()
        File(folder, "ancienne.jpg").writeText("x")
        rig.serve(byteArrayOf(1, 2, 3))

        val states = share(rig.url("p1.jpg"), "../../plage.jpg")

        assertThat(states.first()).isEqualTo(FileAttachmentDownloadState.InProgress(progressPercent = null))
        assertThat(states.last()).isEqualTo(FileAttachmentDownloadState.Completed("content://lent/plage.jpg", "image/jpeg"))
        val kept = checkNotNull(folder.listFiles()).single()
        assertThat(kept.name).isEqualTo("plage.jpg")
        assertThat(kept.readBytes()).isEqualTo(byteArrayOf(1, 2, 3))
        assertThat(shadowOf(context.getSystemService(Context.DOWNLOAD_SERVICE) as DownloadManager).requestCount).isEqualTo(0)
    }

    @Test
    fun `a photo already shown is shared without network`() {
        LocalMediaCaches.source = CachedMediaSource { _, _ -> CachedMedia(ByteArrayInputStream(byteArrayOf(4, 5)), 2) }

        val states = share(rig.url("p1.jpg"))

        assertThat(states.last()).isInstanceOf(FileAttachmentDownloadState.Completed::class.java)
        assertThat(checkNotNull(folder.listFiles()).single().readBytes()).isEqualTo(byteArrayOf(4, 5))
        assertThat(rig.server.requestCount).isEqualTo(0)
        assertThat(File(context.cacheDir, "file-save").listFiles().orEmpty()).isEmpty()
    }

    @Test
    fun `a cut share says it and leaves no half copy, and the next one resumes`() {
        val photo = ByteArray(200_000) { (it % 251).toByte() }
        val url = rig.url("p1.jpg")
        rig.cut(photo)

        assertThat(share(url).last()).isEqualTo(FileAttachmentDownloadState.Failed(FileAttachmentDownloadFailure.NetworkError))
        assertThat(folder.listFiles().orEmpty()).isEmpty()

        val received = rig.files.interruptedBytes(MediaCacheCategory.IMAGES, url)
        rig.serveRest(photo, from = received.toInt())
        assertThat(share(url).last()).isInstanceOf(FileAttachmentDownloadState.Completed::class.java)
        assertThat(checkNotNull(folder.listFiles()).single().readBytes()).isEqualTo(photo)
    }

    @Test
    fun `a server that refuses is a server failure, a piece that is gone is expired`() {
        rig.refuse(500)
        rig.refuse(410)

        assertThat(share(rig.url("p1.jpg")).last()).isEqualTo(FileAttachmentDownloadState.Failed(FileAttachmentDownloadFailure.ServerError))
        assertThat(share(rig.url("p2.jpg")).last()).isEqualTo(FileAttachmentDownloadState.Failed(FileAttachmentDownloadFailure.Expired))
    }
}
