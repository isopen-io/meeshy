package me.meeshy.app.kernel

import com.google.common.truth.Truth.assertThat
import java.io.ByteArrayInputStream
import java.io.IOException
import java.io.InputStream
import kotlinx.coroutines.runBlocking
import me.meeshy.core.kernel.keep.KernelKeepIncoming
import me.meeshy.core.kernel.keep.KernelKeepRefusal
import me.meeshy.sdk.media.CachedMedia
import me.meeshy.sdk.media.CachedMediaSource
import org.junit.Test

/** « Ajouter au Kernel » lit le média que l'appareil a déjà, et n'appelle le réseau que s'il manque (#24642). */
class KernelKeepMediaFetcherTest {

    private val url = "https://cdn.meeshy.me/plage.jpg"
    private val photo = ByteArray(300) { (it % 251).toByte() }
    private val offline = MapFetcher(mapOf(url to KernelKeepFetch.Refused(KernelKeepRefusal.UNREACHABLE)))

    private val noDevice = KernelDeviceMedia { throw AssertionError("la pellicule n'est pas lue pour une adresse du réseau") }

    private val KernelKeepFetch.whole: ByteArray
        get() = (this as KernelKeepFetch.Read).source.let { it.read(0, it.size.toInt()) }

    private fun cacheOf(stream: InputStream, length: Long, onClose: () -> Unit = {}) =
        CachedMediaSource { asked, _ -> if (asked == url) CachedMedia(stream, length, onClose) else null }

    @Test
    fun `a media already on the device is kept offline, without one request`() = runBlocking {
        var closed = 0
        val fetcher = KernelKeepMediaFetcher(noDevice, cacheOf(ByteArrayInputStream(photo), photo.size.toLong()) { closed++ }, offline)

        assertThat(fetcher.fetch(keepRequest(url)).whole).isEqualTo(photo)
        assertThat(offline.reads.get()).isEqualTo(0)
        assertThat(closed).isEqualTo(1)
    }

    @Test
    fun `a media missing from the cache is asked once to the network`() = runBlocking {
        val online = MapFetcher(mapOf(url to KernelKeepFetch.Read(photo)))

        assertThat(KernelKeepMediaFetcher(noDevice, { _, _ -> null }, online).fetch(keepRequest(url)).whole).isEqualTo(photo)
        assertThat(online.reads.get()).isEqualTo(1)
    }

    @Test
    fun `offline is said only when the cache does not hold the media`() = runBlocking {
        assertThat(KernelKeepMediaFetcher(noDevice, { _, _ -> null }, offline).fetch(keepRequest(url)))
            .isEqualTo(KernelKeepFetch.Refused(KernelKeepRefusal.UNREACHABLE))
    }

    @Test
    fun `a cached copy cut short or unreadable counts as missing, never kept in half`() = runBlocking {
        val broken = object : InputStream() {
            override fun read(): Int = throw IOException("cache illisible")
        }
        val caches = listOf<CachedMediaSource>(
            cacheOf(ByteArrayInputStream(photo), photo.size + 1L),
            cacheOf(broken, 3),
            CachedMediaSource { _, _ -> throw IllegalStateException("cache fermé") },
        )
        for (cache in caches) {
            val online = MapFetcher(mapOf(url to KernelKeepFetch.Read(photo)))
            assertThat(KernelKeepMediaFetcher(noDevice, cache, online).fetch(keepRequest(url)).whole).isEqualTo(photo)
            assertThat(online.reads.get()).isEqualTo(1)
        }
    }

    @Test
    fun `a cached media beyond the bound is refused without asking it to the network`() = runBlocking {
        val cache = cacheOf(ByteArrayInputStream(photo), KernelKeepIncoming.MAX_IN_MEMORY + 1)

        assertThat(KernelKeepMediaFetcher(noDevice, cache, offline).fetch(keepRequest(url)))
            .isEqualTo(KernelKeepFetch.Refused(KernelKeepRefusal.TOO_LARGE))
        assertThat(offline.reads.get()).isEqualTo(0)
    }

    @Test
    fun `a media of the device is read where it is, neither from the cache nor from the network`() = runBlocking {
        val address = "content://media/external/images/media/12"
        val untouched = CachedMediaSource { _, _ -> throw AssertionError("cache lu") }
        val fetcher = KernelKeepMediaFetcher({ asked -> KernelKeepFetch.Read(asked.encodeToByteArray()) }, untouched, offline)

        assertThat(fetcher.fetch(keepRequest(address)).whole).isEqualTo(address.encodeToByteArray())
        assertThat(offline.reads.get()).isEqualTo(0)
    }

    /** #26550 : un portrait que l'app n'a jamais montré ne part pas le chercher. */
    @Test
    fun `what is asked of the device alone never reaches the network`() = runBlocking {
        val shown = KernelKeepMediaFetcher(noDevice, cacheOf(ByteArrayInputStream(photo), photo.size.toLong()), offline)
        val broken = CachedMediaSource { _, _ -> throw IOException("cache illisible") }

        assertThat(shown.onDevice(keepRequest(url))?.let { it.read(0, it.size.toInt()) }).isEqualTo(photo)
        assertThat(KernelKeepMediaFetcher(noDevice, { _, _ -> null }, offline).onDevice(keepRequest(url))).isNull()
        assertThat(KernelKeepMediaFetcher(noDevice, broken, offline).onDevice(keepRequest(url))).isNull()
        assertThat(shown.onDevice(keepRequest("file:///data/data/me.meeshy.app/secret"))).isNull()
        assertThat(offline.reads.get()).isEqualTo(0)
    }

    @Test
    fun `a path of the device is never read`() = runBlocking {
        val fetcher = KernelKeepMediaFetcher(noDevice, { _, _ -> throw AssertionError("cache lu") }, offline)

        assertThat(fetcher.fetch(keepRequest("file:///data/data/me.meeshy.app/secret")))
            .isEqualTo(KernelKeepFetch.Refused(KernelKeepRefusal.UNREADABLE))
        assertThat(offline.reads.get()).isEqualTo(0)
    }
}
