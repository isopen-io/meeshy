package me.meeshy.sdk.media

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.async
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import me.meeshy.sdk.model.mediacache.MediaCacheCategory
import me.meeshy.sdk.model.mediacache.MediaCacheKey
import okhttp3.OkHttpClient
import okhttp3.mockwebserver.Dispatcher
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.mockwebserver.RecordedRequest
import okhttp3.mockwebserver.SocketPolicy
import okio.Buffer
import org.junit.After
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File
import java.io.IOException
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.TimeUnit

/**
 * #26837 — un téléchargement coupé reprend là où il s'était arrêté, tant que le cache n'a pas été vidé : même après une
 * relance de l'app, et jamais en recollant deux versions d'un fichier. Jumeau de `DiskCacheStoreResumedTransferTests` (iOS).
 */
class ResumedDownloadTest {
    @get:Rule val folder = TemporaryFolder()

    /** Honore `Range` et `If-Range` comme la passerelle, et coupe au milieu de ce qu'il sert quand [cuts]. */
    private class FileServer : Dispatcher() {
        @Volatile var body = ByteArray(400_000) { (it % 251).toByte() }
        @Volatile var etag: String? = "\"v1\""
        @Volatile var cacheControl = "private, max-age=31536000"
        @Volatile var status: Int? = null
        @Volatile var cuts = false
        @Volatile var slow = false
        val ranges = CopyOnWriteArrayList<String?>()
        val ifRanges = CopyOnWriteArrayList<String?>()

        override fun dispatch(request: RecordedRequest): MockResponse {
            ranges += request.getHeader("Range")
            ifRanges += request.getHeader("If-Range")
            status?.let { return MockResponse().setResponseCode(it) }
            val honoured = request.getHeader("Range")?.takeIf { request.getHeader("If-Range").let { asked -> asked == null || asked == etag } }
            val start = honoured?.removePrefix("bytes=")?.substringBefore('-')?.toInt() ?: 0
            val served = body.copyOfRange(start, body.size)
            val response = MockResponse().setResponseCode(if (honoured == null) 200 else 206)
                .setHeader("Accept-Ranges", "bytes")
                .setHeader("Cache-Control", cacheControl)
                .setBody(Buffer().write(served))
            etag?.let { response.setHeader("ETag", it) }
            if (honoured != null) response.setHeader("Content-Range", "bytes $start-${body.size - 1}/${body.size}")
            if (cuts) response.setSocketPolicy(SocketPolicy.DISCONNECT_DURING_RESPONSE_BODY)
            if (slow) response.throttleBody(40_000, 100, TimeUnit.MILLISECONDS)
            return response
        }
    }

    private val files = FileServer()
    private val server = MockWebServer().apply { dispatcher = files; start() }
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val category = MediaCacheCategory.VIDEO
    private val url get() = server.url("/api/v1/attachments/file/film.mp4").toString()

    @After
    fun tearDown() {
        scope.cancel()
        runCatching { server.shutdown() }
    }

    /** Deux caches faits ici partagent leur dossier : le second est l'app relancée. */
    private fun newCache(budget: Long = 100_000_000) =
        TypedMediaCache(MediaCacheDirs(folder.root, folder.root), budgetOf = { budget }).also { it.sweepStaging() }

    private fun fetcher(cache: TypedMediaCache) = MediaFetcher(cache, MediaFileDownloader(OkHttpClient()), scope)

    private fun <T> blocking(block: suspend () -> T): T = runBlocking { withTimeout(15_000) { block() } }

    private suspend fun cutDownload(cache: TypedMediaCache, of: String = url) {
        val failure = runCatching { fetcher(cache).fetch(category, of) }.exceptionOrNull()
        assertThat(failure).isInstanceOf(IOException::class.java)
    }

    private fun received(cache: TypedMediaCache, of: String = url): Long = cache.interruptedBytes(category, of)

    private fun partialFile(of: String = url) = File(MediaCacheDirs(folder.root, folder.root).dirFor(category), ".partials/${MediaCacheKey.of(of)}")

    @Test
    fun `un transfert coupe reprend a l'octet suivant, apres une relance`() = blocking {
        files.cuts = true
        cutDownload(newCache())
        val relaunched = newCache()
        val kept = received(relaunched)
        assertThat(kept).isGreaterThan(0L)

        files.cuts = false
        val fetched = fetcher(relaunched).fetch(category, url)

        assertThat(fetched.file.readBytes()).isEqualTo(files.body)
        assertThat(files.ranges).containsExactly(null, "bytes=$kept-").inOrder()
        assertThat(files.ifRanges.last()).isEqualTo("\"v1\"")
        assertThat(received(relaunched)).isEqualTo(0L)
        assertThat(partialFile().parentFile?.list().orEmpty()).isEmpty()
    }

    @Test
    fun `plusieurs coupures s'ajoutent`() = blocking {
        val cache = newCache()
        files.cuts = true
        val steps = (1..3).map { cutDownload(cache); received(cache) }
        assertThat(steps).isInStrictOrder()

        files.cuts = false
        assertThat(fetcher(cache).fetch(category, url).file.readBytes()).isEqualTo(files.body)
    }

    @Test
    fun `la progression repart de ce qui est deja recu`() = blocking {
        val cache = newCache()
        files.cuts = true
        cutDownload(cache)
        val kept = received(cache)
        files.cuts = false

        val seen = CopyOnWriteArrayList<Pair<Long, Long>>()
        fetcher(cache).fetch(category, url) { written, expected -> seen += written to expected }

        assertThat(seen.first()).isEqualTo(kept to files.body.size.toLong())
        assertThat(seen.last()).isEqualTo(files.body.size.toLong() to files.body.size.toLong())
    }

    @Test
    fun `un arret demande garde le debut, et la reprise aussitot n'ecrit jamais a deux`() = blocking {
        val cache = newCache()
        val fetcher = fetcher(cache)
        files.slow = true
        val running = scope.async { fetcher.fetch(category, url) }
        while (received(cache) < 40_000) delay(10)
        fetcher.cancel(url)
        runCatching { running.await() }

        files.slow = false
        val fetched = fetcher.fetch(category, url)

        assertThat(fetched.file.readBytes()).isEqualTo(files.body)
        assertThat(files.ranges.last()).isNotNull()
    }

    @Test
    fun `un fichier change sur le serveur repart de zero, en une requete`() = blocking {
        val cache = newCache()
        files.cuts = true
        cutDownload(cache)
        files.cuts = false
        files.etag = "\"v2\""
        files.body = ByteArray(300_000) { (it % 13).toByte() }

        val fetched = fetcher(cache).fetch(category, url)

        assertThat(fetched.file.readBytes()).isEqualTo(files.body)
        assertThat(files.ranges).hasSize(2)
    }

    @Test
    fun `sans validateur fort rien n'est garde`() = blocking {
        listOf("W/\"v1\"", null).forEach { etag ->
            val cache = newCache()
            files.etag = etag
            files.cuts = true
            cutDownload(cache)
            assertThat(received(cache)).isEqualTo(0L)
            assertThat(cache.stagingDir(category).listFiles().orEmpty()).isEmpty()
        }
        files.cuts = false
        fetcher(newCache()).fetch(category, url)
        assertThat(files.ranges.filterNotNull()).isEmpty()
    }

    @Test
    fun `une vue unique ou un ephemere ne laisse aucun debut`() = blocking {
        listOf("private, no-store", "private, no-cache").forEach { directive ->
            val cache = newCache()
            files.cacheControl = directive
            files.cuts = true
            cutDownload(cache)
            assertThat(received(cache)).isEqualTo(0L)
            assertThat(cache.sizeOf(category)).isEqualTo(0L)
        }
    }

    @Test
    fun `un fichier rappele efface son debut, un serveur absent le garde`() = blocking {
        listOf(404 to false, 410 to false, 401 to true, 503 to true).forEach { (status, keeps) ->
            val cache = newCache()
            files.status = null
            files.cuts = true
            cutDownload(cache)
            files.status = status
            cutDownload(cache)
            assertThat(received(cache) > 0L).isEqualTo(keeps)
            cache.clear(category)
        }
    }

    @Test
    fun `vider le cache efface les debuts, et ils comptent dans sa taille`() = blocking {
        val cache = newCache()
        files.cuts = true
        cutDownload(cache)
        assertThat(cache.sizeOf(category)).isEqualTo(received(cache))

        cache.clear(category)

        assertThat(cache.sizeOf(category)).isEqualTo(0L)
        assertThat(received(newCache())).isEqualTo(0L)
    }

    @Test
    fun `au plafond le plus ancien debut part, un debut vieux d'un mois reste sinon`() = blocking {
        val other = server.url("/api/v1/attachments/file/autre.mp4").toString()
        files.cuts = true
        val cache = newCache()
        cutDownload(cache)
        cutDownload(cache, other)
        partialFile().setLastModified(System.currentTimeMillis() - 31L * 24 * 3600 * 1000)

        cache.evictToBudget(category)
        assertThat(received(cache)).isGreaterThan(0L)

        newCache(budget = received(cache) + 1).evictToBudget(category)
        assertThat(received(cache)).isEqualTo(0L)
        assertThat(received(cache, other)).isGreaterThan(0L)
    }
}
