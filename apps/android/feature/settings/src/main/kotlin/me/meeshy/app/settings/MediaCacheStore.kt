package me.meeshy.app.settings

import android.content.Context
import dagger.hilt.android.qualifiers.ApplicationContext
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import me.meeshy.sdk.cache.purge.CacheMediaDisks
import me.meeshy.sdk.cache.purge.MediaDiskStore
import me.meeshy.sdk.media.MediaCacheDirs
import me.meeshy.sdk.media.TypedMediaCache
import me.meeshy.sdk.model.mediacache.CacheMediaKind
import me.meeshy.sdk.model.mediacache.MediaCacheCategory
import me.meeshy.sdk.model.mediacache.MediaCacheReport
import me.meeshy.ui.component.media.MeeshyMediaCache
import java.io.File
import javax.inject.Inject
import javax.inject.Singleton

/**
 * Reads and clears the app's on-disk media caches. Product-side orchestration (it knows the
 * concrete Android cache-directory layout) — kept out of the SDK per the purity rule; the pure,
 * directory-agnostic size/delete arithmetic lives in [MediaCacheScanner].
 */
interface MediaCacheStore {
    /** Current per-category disk usage. */
    suspend fun report(): MediaCacheReport

    /** Delete the cached files of the given categories (no-op for categories with no directory). */
    suspend fun clear(categories: Set<MediaCacheCategory>)
}

/**
 * Disk-backed [MediaCacheStore]. AUDIO and VIDEO are the two Media3 `SimpleCache`s of
 * [MeeshyMediaCache] (`media-cache/Audio/spans`, `media-cache/Video/spans`): an open SimpleCache
 * owns its folder, so both size and clear go through its API, never through the files beneath it.
 * IMAGES is Coil's `image_cache` folder, measured and cleared by [MediaCacheScanner]. Every category
 * adds the whole files of [TypedMediaCache] and the beginnings an interrupted download left behind
 * (#26837): what the device holds is what this screen says, and what it empties. DOCUMENTS lives
 * nowhere else. A not-yet-created folder is a graceful no-op.
 */
@Singleton
class AndroidMediaCacheStore @Inject constructor(
    @ApplicationContext private val context: Context,
    private val files: TypedMediaCache,
) : MediaCacheStore, CacheMediaDisks {

    private val dirs = MediaCacheDirs(context.cacheDir, context.cacheDir)

    private val coilDirectory = File(context.cacheDir, "image_cache")

    private val media3Categories: Set<MediaCacheCategory> = setOf(MediaCacheCategory.AUDIO, MediaCacheCategory.VIDEO)

    private val media3: MeeshyMediaCache get() = MeeshyMediaCache.get(context)

    private val coilImages = DirectoryMediaDiskStore.coil(coilDirectory)
    private val audioStore = Media3DiskStore { media3.cacheFor(MediaCacheCategory.AUDIO) }
    private val videoStore = Media3DiskStore { media3.cacheFor(MediaCacheCategory.VIDEO) }

    /**
     * Les stockages par nature de fichier, mesurés et purgés PAR CLÉ (purge sélective) : celui du lecteur, puis les
     * fichiers entiers et les débuts du cache typé ; une image vit dans Coil, en fichier entier ou en vignette.
     */
    override fun stores(kind: CacheMediaKind): List<MediaDiskStore> = when (kind) {
        CacheMediaKind.IMAGES -> listOf(coilImages) + typed(MediaCacheCategory.IMAGES) + typed(MediaCacheCategory.THUMBNAILS)
        CacheMediaKind.VIDEOS -> listOf(videoStore) + typed(MediaCacheCategory.VIDEO)
        CacheMediaKind.AUDIO -> listOf(audioStore) + typed(MediaCacheCategory.AUDIO)
        CacheMediaKind.DOCUMENTS -> typed(MediaCacheCategory.DOCUMENTS)
    }

    private fun typed(category: MediaCacheCategory): List<MediaDiskStore> = listOf(
        DirectoryMediaDiskStore.partials(dirs.partialsDirFor(category)),
        DirectoryMediaDiskStore.typed(dirs.dirFor(category)),
    )

    override suspend fun report(): MediaCacheReport = withContext(Dispatchers.IO) {
        MediaCacheReport.of(MediaCacheCategory.entries.associateWith { playerBytes(it) + files.sizeOf(it) })
    }

    override suspend fun clear(categories: Set<MediaCacheCategory>): Unit = withContext(Dispatchers.IO) {
        categories.forEach { category ->
            when (category) {
                in media3Categories -> media3.clear(category)
                MediaCacheCategory.IMAGES -> MediaCacheScanner.clear(coilDirectory)
                else -> Unit
            }
            files.clear(category)
        }
    }

    /** Ce que le lecteur de la catégorie garde à part du cache typé : tronçons Media3, images Coil. */
    private fun playerBytes(category: MediaCacheCategory): Long = when (category) {
        in media3Categories -> media3.diskBytes(category)
        MediaCacheCategory.IMAGES -> MediaCacheScanner.sizeOf(coilDirectory)
        else -> 0L
    }
}
