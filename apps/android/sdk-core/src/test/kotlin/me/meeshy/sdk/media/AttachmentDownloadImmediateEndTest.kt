package me.meeshy.sdk.media

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.async
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.model.media.AttachmentDownloadEvent
import me.meeshy.sdk.model.media.DownloadOrigin
import me.meeshy.sdk.model.mediacache.MediaCacheCategory
import okhttp3.Call
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File
import java.io.IOException

/**
 * #26814 : un transfert qui finit avant même que `start` rende la main. La portée exécute tout sur place et le réseau échoue
 * à l'appel, donc l'ordre est le même à chaque passage.
 */
@OptIn(ExperimentalCoroutinesApi::class)
class AttachmentDownloadImmediateEndTest {
    @get:Rule val folder = TemporaryFolder()

    private val url = "https://media.test/u/photo.jpg"
    private val category = MediaCacheCategory.IMAGES
    private val cache by lazy { TypedMediaCache(MediaCacheDirs(folder.root, folder.root)) }

    private fun center(scope: CoroutineScope, network: Call.Factory = Call.Factory { throw IOException("no route") }) =
        AttachmentDownloadCenter(MediaFetcher(cache, MediaFileDownloader(network), scope), cache, scope)

    private val onTheSpot = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined)

    @Test
    fun `a failure that comes at once is returned, never lost`() = runTest {
        val end = center(onTheSpot).startToEnd(url, 10, category, DownloadOrigin.AUTOMATIC)

        assertThat(end).isEqualTo(AttachmentDownloadEvent.Failed(gone = false))
    }

    @Test
    fun `a file already on disk ends at once, and says so`() = runTest {
        cache.store(category, url, File(cache.stagingDir(category), "pre").apply { writeBytes(ByteArray(7)) })

        val end = center(onTheSpot).startToEnd(url, 0, category, DownloadOrigin.AUTOMATIC)

        assertThat(end).isEqualTo(AttachmentDownloadEvent.Finished(7))
    }

    @Test
    fun `asked while the same transfer runs, it joins it and gets its end`() = runTest {
        var calls = 0
        val later = CoroutineScope(SupervisorJob() + StandardTestDispatcher(testScheduler))
        val center = center(later, Call.Factory { calls++; throw IOException("no route") })
        center.start(url, 10, category, DownloadOrigin.MANUAL)
        val joined = async(start = CoroutineStart.UNDISPATCHED) { center.startToEnd(url, 10, category, DownloadOrigin.AUTOMATIC) }
        assertThat(center.endWaiterCount(url)).isEqualTo(1)

        assertThat(joined.await()).isEqualTo(AttachmentDownloadEvent.Failed(gone = false))
        assertThat(calls).isEqualTo(1)
        assertThat(center.endWaiterCount(url)).isEqualTo(0)
    }

    @Test
    fun `nothing to fetch has no end`() = runTest {
        assertThat(center(onTheSpot).startToEnd("", 0, category, DownloadOrigin.AUTOMATIC)).isNull()
    }
}
