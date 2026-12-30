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
        @Volatile var servedEtag: String? = null
        @Volatile var cacheControl = "private, max-age=31536000"
        @Volatile var status: Int? = null
        @Volatile var cuts = false
        @Volatile var slow = false
        @Volatile var expired: Set<String> = emptySet()
        @Volatile var sheet: MockResponse = MockResponse().setResponseCode(404)
        val sheets = CopyOnWriteArrayList<String>()
        val ranges = CopyOnWriteArrayList<String?>()
        val ifRanges = CopyOnWriteArrayList<String?>()

        override fun dispatch(request: RecordedRequest): MockResponse {
            val path = request.path.orEmpty()
            if (path.endsWith("/metadata")) {
                sheets += path
                return sheet
            }
            ranges += request.getHeader("Range")
            ifRanges += request.getHeader("If-Range")
            if (path in expired) return MockResponse().setResponseCode(404)
            status?.let { return MockResponse().setResponseCode(it) }
            val honoured = request.getHeader("Range")?.takeIf { request.getHeader("If-Range").let { asked -> asked == null || asked == etag } }
            val start = honoured?.removePrefix("bytes=")?.substringBefore('-')?.toInt() ?: 0
            val served = body.copyOfRange(start, body.size)
            val response = MockResponse().setResponseCode(if (honoured == null) 200 else 206)
                .setHeader("Accept-Ranges", "bytes")
                .setHeader("Cache-Control", cacheControl)
                .setBody(Buffer().write(served))
            (servedEtag ?: etag)?.let { response.setHeader("ETag", it) }
            if (honoured != null) response.setHeader("Content-Range", contentRange(start))
            if (cuts) response.setSocketPolicy(SocketPolicy.DISCONNECT_DURING_RESPONSE_BODY)
            if (slow) response.throttleBody(40_000, 100, TimeUnit.MILLISECONDS)
            return response
        }

        @Volatile var contentRange: (Int) -> String = { start -> "bytes $start-${body.size - 1}/${body.size}" }
    }

    private val files = FileServer()
    private val server = MockWebServer().apply { dispatcher = files; start() }
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private var category = MediaCacheCategory.VIDEO
    private val url get() = server.url("/api/v1/attachments/file/film.mp4").toString()

    private fun signedPath(hour: Int) = "/api/v1/attachments/signed/68f0c0.68f1c1.${1_760_000_400 + hour * 3600}.mac$hour/2026%2F12%2F68f0%2Ffilm.mp4"

    private fun urlOf(path: String) = server.url("/").toString().removeSuffix("/") + path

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
    fun `une suite d'une autre version ou d'une autre taille ne se recolle jamais`() = blocking {
        val lies = listOf<Pair<String?, (Int) -> String>>(
            "\"v2\"" to { start -> "bytes $start-399999/400000" },
            "\"v1\"" to { start -> "bytes $start-899999/900000" },
            "\"v1\"" to { start -> "bytes ${start + 1}-399999/400000" },
        )
        lies.forEach { (served, range) ->
            val cache = newCache()
            files.etag = "\"v1\""
            files.cuts = true
            cutDownload(cache)
            files.cuts = false
            files.contentRange = range
            files.servedEtag = served
            cutDownload(cache)
            assertThat(received(cache)).isEqualTo(0L)
            assertThat(cache.contains(category, url)).isFalse()
            files.servedEtag = null
        }
    }

    @Test
    fun `un document reprend comme une video, et se garde`() = blocking {
        category = MediaCacheCategory.DOCUMENTS
        val document = server.url("/api/v1/attachments/file/contrat.pdf").toString()
        files.cuts = true
        cutDownload(newCache(), document)
        val kept = received(newCache(), document)
        files.cuts = false

        fetcher(newCache()).fetch(category, document)
        server.shutdown()

        assertThat(files.ranges.last()).isEqualTo("bytes=$kept-")
        assertThat(fetcher(newCache()).fetch(category, document).file.readBytes()).isEqualTo(files.body)
    }

    @Test
    fun `une semaine plus tard, l'adresse signee est echue, elle se renouvelle et la suite descend`() = blocking {
        val lastWeek = signedPath(0)
        val today = signedPath(168)
        files.cuts = true
        cutDownload(newCache(), urlOf(lastWeek))
        val kept = received(newCache(), urlOf(lastWeek))
        files.cuts = false
        files.expired = setOf(lastWeek)
        files.sheet = MockResponse().setBody("""{"success":true,"data":{"attachment":{"id":"68f0c0","fileUrl":"$today"}}}""")

        val fetched = fetcher(newCache()).fetch(category, urlOf(lastWeek))

        assertThat(fetched.file.readBytes()).isEqualTo(files.body)
        assertThat(files.sheets).containsExactly("/api/v1/attachments/68f0c0/metadata")
        assertThat(files.ranges.last()).isEqualTo("bytes=$kept-")
        assertThat(newCache().contains(category, urlOf(today))).isTrue()
    }

    @Test
    fun `l'adresse signee a change entre-temps, le debut se retrouve sous la neuve`() = blocking {
        files.cuts = true
        cutDownload(newCache(), urlOf(signedPath(0)))
        val kept = received(newCache(), urlOf(signedPath(1)))
        files.cuts = false

        fetcher(newCache()).fetch(category, urlOf(signedPath(1)))

        assertThat(kept).isGreaterThan(0L)
        assertThat(files.ranges.last()).isEqualTo("bytes=$kept-")
    }

    @Test
    fun `la fiche ne repond pas, le debut reste, la piece n'existe plus, il part`() = blocking {
        val old = signedPath(0)
        val same = MockResponse().setBody("""{"data":{"attachment":{"fileUrl":"$old"}}}""")
        listOf(MockResponse().setResponseCode(503) to true, MockResponse().setResponseCode(404) to false, same to false).forEach { (sheet, keeps) ->
            val cache = newCache()
            files.expired = emptySet()
            files.cuts = true
            cutDownload(cache, urlOf(old))
            files.expired = setOf(old)
            files.sheet = sheet

            val failure = runCatching { fetcher(cache).fetch(category, urlOf(old)) }.exceptionOrNull()

            assertThat(failure is MediaGoneException).isEqualTo(!keeps)
            assertThat(received(cache, urlOf(old)) > 0L).isEqualTo(keeps)
            cache.clear(category)
        }
        assertThat(files.sheets).hasSize(3)
    }

    @Test
    fun `le cache vide pendant un transfert l'arrete sans rien laisser`() = blocking {
        listOf("private, max-age=31536000", "private, no-store").forEach { directive ->
            val cache = newCache()
            files.cacheControl = directive
            files.slow = true
            val running = scope.async { runCatching { fetcher(cache).fetch(category, url) }.exceptionOrNull() }
            while (File(MediaCacheDirs(folder.root, folder.root).dirFor(category), ".staging").list().orEmpty().isEmpty() && received(cache) == 0L) delay(10)

            newCache().clear(category)

            assertThat(running.await()).isInstanceOf(SharedTransferCancelledException::class.java)
            assertThat(cache.sizeOf(category)).isEqualTo(0L)
            assertThat(cache.contains(category, url)).isFalse()
        }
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
