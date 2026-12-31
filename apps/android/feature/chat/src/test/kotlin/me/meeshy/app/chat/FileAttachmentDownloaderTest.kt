package me.meeshy.app.chat

import android.app.DownloadManager
import android.content.Context
import android.net.Uri
import com.google.common.truth.Truth.assertThat
import java.io.File
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.toList
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import me.meeshy.sdk.model.mediacache.MediaCacheCategory
import me.meeshy.sdk.model.mediacache.MediaCacheKey
import org.junit.After
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

/** #26861 — un document reçu dans une conversation se garde, se rouvre hors ligne, et reprend où il s'était arrêté. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class FileAttachmentDownloaderTest {

    private val context: Context = RuntimeEnvironment.getApplication()
    private val rig = FileTransferRig(context.cacheDir)
    private val lent = mutableListOf<File>()
    private val downloader = FileAttachmentDownloader(context, rig.media).apply {
        lend = { file, name -> lent += file; Uri.parse("content://lent/$name") }
    }
    private val contract = ByteArray(200_000) { (it % 251).toByte() }

    @After
    fun tearDown() = rig.close()

    private fun open(url: String): Flow<FileAttachmentDownloadState> = downloader.download(url, "contrat.pdf", "application/pdf")

    private fun <T> blocking(block: suspend () -> T): T = runBlocking { withTimeout(15_000) { block() } }

    @Test
    fun `a received document is lent under its name and reopens without network`() = blocking {
        val url = rig.url("a1.pdf")
        rig.serve(contract)
        assertThat(downloader.isHere(url, "application/pdf")).isFalse()

        val first = open(url).toList()
        val again = open(url).toList()

        assertThat(first.first()).isEqualTo(FileAttachmentDownloadState.InProgress(progressPercent = null))
        assertThat(first.last()).isEqualTo(FileAttachmentDownloadState.Completed("content://lent/contrat.pdf", "application/pdf"))
        assertThat(again.last()).isEqualTo(first.last())
        assertThat(lent.last().readBytes()).isEqualTo(contract)
        assertThat(downloader.isHere(url, "application/pdf")).isTrue()
        assertThat(rig.server.requestCount).isEqualTo(1)
        assertThat(shadowOf(context.getSystemService(Context.DOWNLOAD_SERVICE) as DownloadManager).requestCount).isEqualTo(0)
    }

    @Test
    fun `a document cut by the network resumes where it stopped`() = blocking {
        val url = rig.url("a1.pdf")
        rig.cut(contract)
        assertThat(open(url).toList().last()).isEqualTo(FileAttachmentDownloadState.Failed(FileAttachmentDownloadFailure.NetworkError))
        val kept = rig.files.interruptedBytes(MediaCacheCategory.DOCUMENTS, url)
        assertThat(kept).isGreaterThan(0L)

        rig.serveRest(contract, from = kept.toInt())
        val resumed = open(url).toList()

        assertThat(resumed.last()).isInstanceOf(FileAttachmentDownloadState.Completed::class.java)
        assertThat(lent.last().readBytes()).isEqualTo(contract)
        rig.server.takeRequest()
        assertThat(rig.server.takeRequest().getHeader("Range")).isEqualTo("bytes=$kept-")
    }

    @Test
    fun `cancelling keeps what was received, for the next opening`() = blocking {
        val url = rig.url("a1.pdf")
        rig.serveSlowly(contract)
        open(url).first { (it as? FileAttachmentDownloadState.InProgress)?.progressPercent ?: 0 > 0 }

        val kept = rig.files.partials(MediaCacheCategory.DOCUMENTS)
            .exclusively(MediaCacheKey.of(url)) { it.resumePoint()?.offset ?: 0L }

        assertThat(kept).isGreaterThan(0L)
        assertThat(kept).isLessThan(contract.size.toLong())
        assertThat(downloader.isHere(url, "application/pdf")).isFalse()
        assertThat(lent).isEmpty()
    }

    @Test
    fun `a piece the gateway forbids to keep is only a temporary copy`() = blocking {
        val url = rig.url("a1.pdf")
        rig.serve(contract, cacheControl = "no-store")

        assertThat(open(url).toList().last()).isInstanceOf(FileAttachmentDownloadState.Completed::class.java)

        assertThat(lent.single().parentFile?.name).isEqualTo("shared-media")
        assertThat(lent.single().readBytes()).isEqualTo(contract)
        assertThat(downloader.isHere(url, "application/pdf")).isFalse()
        assertThat(rig.files.stagingDir(MediaCacheCategory.DOCUMENTS).listFiles().orEmpty()).isEmpty()
    }

    @Test
    fun `a piece that is gone is expired, a server that refuses is a server failure`() = blocking {
        rig.refuse(404)
        rig.refuse(500)

        val gone = open(rig.url("a1.pdf")).toList()
        val refused = open(rig.url("a2.pdf")).toList()

        assertThat(gone.last()).isEqualTo(FileAttachmentDownloadState.Failed(FileAttachmentDownloadFailure.Expired))
        assertThat(refused.last()).isEqualTo(FileAttachmentDownloadState.Failed(FileAttachmentDownloadFailure.ServerError))
    }
}
