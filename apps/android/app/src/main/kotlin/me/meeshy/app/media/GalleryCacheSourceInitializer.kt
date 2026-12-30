package me.meeshy.app.media

import android.content.Context
import coil.annotation.ExperimentalCoilApi
import coil.imageLoader
import dagger.Binds
import dagger.Module
import dagger.hilt.InstallIn
import dagger.hilt.android.qualifiers.ApplicationContext
import dagger.hilt.components.SingletonComponent
import dagger.multibindings.IntoSet
import java.io.IOException
import javax.inject.Inject
import me.meeshy.app.startup.AppInitializer
import me.meeshy.sdk.media.CachedMedia
import me.meeshy.sdk.media.CachedMediaSource
import me.meeshy.sdk.media.LocalMediaCaches
import me.meeshy.sdk.media.TypedMediaCache
import me.meeshy.sdk.model.mediacache.MediaCacheCategory
import me.meeshy.ui.component.media.MeeshyMediaCache

/**
 * « Enregistrer » et « Ajouter au Kernel » lisent le cache AVANT le réseau (#25143, #24642) : une image déjà affichée est
 * dans le cache disque de Coil (clé = URL), une vidéo ou un son déjà joués en entier dans ceux de Media3, un document
 * déjà ouvert dans le cache des fichiers. Rien n'est retéléchargé quand le média est déjà là ; le reste vient du réseau, comme avant.
 */
class GalleryCacheSourceInitializer @Inject constructor(
    @ApplicationContext private val context: Context,
    private val files: TypedMediaCache,
) : AppInitializer {

    override fun initialize() {
        LocalMediaCaches.source = CachedMediaSource { url, mimeHint ->
            when (val category = LocalMediaCaches.categoryOf(url, mimeHint)) {
                MediaCacheCategory.AUDIO, MediaCacheCategory.VIDEO -> MeeshyMediaCache.get(context).openCached(category, url)
                MediaCacheCategory.DOCUMENTS -> files.file(category, url)?.let { CachedMedia(it.inputStream(), it.length()) }
                else -> openImage(url)
            }
        }
    }

    @OptIn(ExperimentalCoilApi::class)
    private fun openImage(url: String): CachedMedia? {
        val snapshot = context.imageLoader.diskCache?.openSnapshot(url) ?: return null
        return try {
            val file = snapshot.data.toFile()
            CachedMedia(file.inputStream(), file.length(), snapshot::close)
        } catch (failure: IOException) {
            snapshot.close()
            throw failure
        }
    }
}

@Module
@InstallIn(SingletonComponent::class)
interface GalleryCacheSourceModule {
    @Binds
    @IntoSet
    fun galleryCacheSourceInitializer(impl: GalleryCacheSourceInitializer): AppInitializer
}
