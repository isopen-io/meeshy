package me.meeshy.sdk.media

import kotlinx.coroutines.CoroutineScope
import me.meeshy.sdk.model.mediacache.MediaCacheCategory
import me.meeshy.sdk.model.mediacache.MediaCacheKey
import me.meeshy.sdk.model.mediacache.MediaTransferProfile
import java.io.File
import java.io.IOException

/** Un média disponible localement. [persisted] faux : `no-store` / `no-cache`, le fichier est un transit à jeter. */
class FetchedMedia(val file: File, val bytes: Long, val persisted: Boolean)

/**
 * **L'entonnoir réseau des médias** (miroir de `DiskCacheStore.data(for:profile:progress:)`, iOS) : le seul chemin par
 * lequel un média rejoint le disque. Une clé déjà là se rend SANS réseau (y compris hors ligne) ; sinon le transfert
 * est partagé avec tout autre appelant de la même clé ([SingleFlightDownloads]), écrit en flux vers un fichier de
 * transit, puis déplacé sous sa clé canonique selon la directive `Cache-Control` : `no-store` et `no-cache` ne
 * persistent rien, 404/410 nettoie la copie locale. Un transfert coupé laisse son début dans [PartialDownloads], et le
 * suivant n'en demande que la suite (#26837).
 */
class MediaFetcher(
    private val cache: TypedMediaCache,
    private val downloader: MediaFileDownloader,
    scope: CoroutineScope,
) {
    private val flights = SingleFlightDownloads<FetchedMedia>(scope)

    fun requestedProfile(key: String): MediaTransferProfile? = flights.requestedProfile(key)

    fun cancel(key: String) = flights.cancel(key)

    suspend fun fetch(
        category: MediaCacheCategory,
        url: String,
        expectedBytes: Long = 0L,
        profile: MediaTransferProfile = MediaTransferProfile.STANDARD,
        onProgress: (written: Long, expected: Long) -> Unit = { _, _ -> },
    ): FetchedMedia {
        cache.file(category, url)?.let { return FetchedMedia(it, it.length(), persisted = true) }
        return flights.run(url, profile, onProgress) { _, report ->
            cache.partials(category).exclusively(MediaCacheKey.of(url)) { partial -> transfer(category, url, expectedBytes, partial, report) }
        }
    }

    private suspend fun transfer(
        category: MediaCacheCategory,
        url: String,
        expectedBytes: Long,
        partial: PartialDownload,
        report: (Long, Long) -> Unit,
    ): FetchedMedia {
        cache.file(category, url)?.let { return FetchedMedia(it, it.length(), persisted = true) }
        val staged = try {
            downloader.download(url, cache.stagingDir(category), expectedBytes, partial, report)
        } catch (gone: MediaGoneException) {
            cache.remove(category, url)
            throw gone
        } catch (cut: IOException) {
            cache.evictToBudget(category, setOf(MediaCacheKey.of(url)))
            throw cut
        }
        if (!staged.directive.mayPersist) return FetchedMedia(staged.file, staged.bytes, persisted = false)
        val stored = cache.store(category, url, staged.file, inFlightKeys = setOf(MediaCacheKey.of(url)))
        partial.forget()
        return FetchedMedia(stored, stored.length(), persisted = true)
    }
}
