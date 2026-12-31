package me.meeshy.sdk.media

import kotlinx.coroutines.CoroutineScope
import me.meeshy.sdk.model.mediacache.MediaCacheCategory
import me.meeshy.sdk.model.mediacache.MediaCacheKey
import me.meeshy.sdk.model.mediacache.MediaTransferProfile
import me.meeshy.sdk.model.mediacache.SignedMediaAddress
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
 * suivant n'en demande que la suite (#26837), une heure ou un mois plus tard : une adresse signée échue se renouvelle.
 */
class MediaFetcher(
    private val cache: TypedMediaCache,
    private val downloader: MediaFileDownloader,
    scope: CoroutineScope,
) {
    private val flights = SingleFlightDownloads<FetchedMedia>(scope)

    fun requestedProfile(key: String): MediaTransferProfile? = flights.requestedProfile(key)

    fun cancel(key: String) = flights.cancel(key)

    /** Règle SYNCHRONE « déjà sur l'appareil, entier ». */
    fun isHere(category: MediaCacheCategory, url: String): Boolean = cache.contains(category, url)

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
            staged(category, url, expectedBytes, partial, report)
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

    private suspend fun staged(
        category: MediaCacheCategory,
        url: String,
        expectedBytes: Long,
        partial: PartialDownload,
        report: (Long, Long) -> Unit,
    ): StagedDownload {
        val directory = cache.stagingDir(category)
        return try {
            downloader.download(url, directory, expectedBytes, partial, report)
        } catch (refused: MediaGoneException) {
            downloader.download(renewed(url, refused), directory, expectedBytes, partial, report)
        }
    }

    /**
     * Une adresse signée vaut quelques heures : son refus ne dit rien du fichier. La fiche de la pièce rend l'adresse du
     * moment ; [refused] ne fait foi que si la pièce n'existe plus, ou si l'adresse refusée est déjà la bonne.
     */
    private suspend fun renewed(url: String, refused: MediaGoneException): String {
        val signed = SignedMediaAddress.parse(url) ?: throw refused
        return signed.servedIn(downloader.text(signed.sheetUrl))?.takeIf { it != url } ?: throw refused
    }
}
