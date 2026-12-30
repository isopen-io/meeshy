package me.meeshy.sdk.media

import me.meeshy.sdk.model.mediacache.CachedFileInfo
import me.meeshy.sdk.model.mediacache.LruEvictionPlan
import me.meeshy.sdk.model.mediacache.MediaCacheBudget
import me.meeshy.sdk.model.mediacache.MediaCacheCategory
import me.meeshy.sdk.model.mediacache.MediaCacheKey
import me.meeshy.sdk.model.mediacache.MediaPinTable
import java.io.File
import java.io.IOException
import java.util.concurrent.ConcurrentHashMap

/**
 * **Le cache disque typé des médias téléchargés** (audio, image, vidéo, document), miroir de `DiskCacheStore` côté iOS. Un média
 * vit en UN fichier entier sous sa clé canonique ([MediaCacheKey]) dans le dossier de sa catégorie — l'emplacement que
 * [LocalMediaFileResolver] interroge déjà. Les octets arrivent d'un fichier de transit du MÊME volume ([stagingDir]) et
 * s'y rangent par un renommage : jamais d'octets chargés en mémoire.
 *
 * Borné : après chaque rangement, [LruEvictionPlan] évince les plus anciens (dernier accès) jusqu'à repasser sous le
 * budget, sans toucher une épingle active ni une clé en cours d'écriture.
 */
class TypedMediaCache(
    private val dirs: MediaCacheDirs,
    private val budgetOf: (MediaCacheCategory) -> Long = { MediaCacheBudget.of(it).diskMaxBytes },
    private val pins: suspend (MediaCacheCategory) -> MediaPinTable = { MediaPinTable() },
    private val clock: () -> Long = System::currentTimeMillis,
) {
    private val shelves = ConcurrentHashMap<MediaCacheCategory, PartialDownloads>()

    /** Les téléchargements interrompus de [category], repris au suivant (#26837). */
    fun partials(category: MediaCacheCategory): PartialDownloads =
        shelves.computeIfAbsent(category) { PartialDownloads(dirs.partialsDirFor(it)) }

    /** Les octets de [url] déjà reçus par un transfert qui n'est pas allé au bout ; `0` s'il n'y en a pas. */
    fun interruptedBytes(category: MediaCacheCategory, url: String): Long =
        partials(category).of(MediaCacheKey.of(url)).resumePoint()?.offset ?: 0L

    /** Le fichier entier de [url], ou `null`. Une lecture rafraîchit son rang LRU. */
    fun file(category: MediaCacheCategory, url: String): File? {
        val file = held(category, url) ?: return null
        file.setLastModified(clock())
        return file
    }

    /** Règle SYNCHRONE « déjà sur l'appareil » : un `stat`, sans rafraîchir le rang. */
    fun contains(category: MediaCacheCategory, url: String): Boolean = held(category, url) != null

    private fun held(category: MediaCacheCategory, url: String): File? =
        MediaCacheKey.all(url).map { File(dirs.dirFor(category), it) }.firstOrNull { it.isFile && it.length() > 0L }

    /** Le dossier de transit d'une catégorie — sur le même volume que le cache, pour que le renommage soit atomique. */
    fun stagingDir(category: MediaCacheCategory): File = File(dirs.dirFor(category), STAGING_DIR).apply { mkdirs() }

    /** Vide les fichiers de transit laissés par un processus interrompu ; les débuts reprenables restent. */
    fun sweepStaging() {
        MediaCacheCategory.entries.forEach(::sweepStaging)
    }

    private fun sweepStaging(category: MediaCacheCategory) {
        File(dirs.dirFor(category), STAGING_DIR).listFiles()?.forEach { it.delete() }
    }

    /**
     * Range [staged] sous la clé de [url] (renommage, repli copie) puis évince au budget. Rend le fichier rangé.
     * [staged] disparaît en cas de succès comme d'échec.
     */
    suspend fun store(category: MediaCacheCategory, url: String, staged: File, inFlightKeys: Set<String> = emptySet()): File {
        val dir = dirs.dirFor(category).apply { mkdirs() }
        val target = File(dir, MediaCacheKey.of(url))
        try {
            if (target.exists()) target.delete()
            if (!staged.renameTo(target)) {
                staged.copyTo(target, overwrite = true)
                staged.delete()
            }
        } catch (failure: IOException) {
            staged.delete()
            target.delete()
            throw failure
        }
        target.setLastModified(clock())
        evictToBudget(category, inFlightKeys + target.name)
        return target
    }

    fun remove(category: MediaCacheCategory, url: String) {
        MediaCacheKey.all(url).forEach { File(dirs.dirFor(category), it).delete() }
        partials(category).of(MediaCacheKey.of(url)).forget()
    }

    fun sizeOf(category: MediaCacheCategory): Long = (entries(category) + partials(category).files()).sumOf { it.length() }

    /** Vide la catégorie (changement de compte, purge). Un transfert en cours voit son fichier parti, et s'arrête. */
    fun clear(category: MediaCacheCategory) {
        entries(category).forEach { it.delete() }
        sweepStaging(category)
        partials(category).clear()
    }

    suspend fun evictToBudget(category: MediaCacheCategory, inFlightKeys: Set<String> = emptySet()) {
        val shelf = partials(category)
        val infos = entries(category).map { CachedFileInfo(it.name, it.length(), it.lastModified()) } +
            shelf.idleFiles().map { CachedFileInfo(PARTIAL_PREFIX + it.name, it.length(), it.lastModified()) }
        val victims = LruEvictionPlan.victims(infos, budgetOf(category), pins(category), clock(), inFlightKeys)
        val dir = dirs.dirFor(category)
        victims.forEach { victim ->
            if (victim.startsWith(PARTIAL_PREFIX)) shelf.of(victim.removePrefix(PARTIAL_PREFIX)).forget() else File(dir, victim).delete()
        }
    }

    private fun entries(category: MediaCacheCategory): List<File> =
        dirs.dirFor(category).listFiles { file -> file.isFile && !file.name.startsWith(".") }?.toList().orEmpty()

    private companion object {
        const val STAGING_DIR = ".staging"
        const val PARTIAL_PREFIX = ".partials/"
    }
}
