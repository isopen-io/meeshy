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
import java.io.File
import javax.inject.Inject
import me.meeshy.app.startup.AppInitializer
import me.meeshy.sdk.media.CachedMediaSource
import me.meeshy.sdk.media.GalleryMediaSaver
import me.meeshy.sdk.model.GallerySaveTargetResolver
import me.meeshy.sdk.model.mediacache.MediaCacheCategory
import me.meeshy.sdk.model.mediacache.MediaCacheKey
import me.meeshy.ui.component.media.MeeshyMediaCache

/**
 * L'enregistrement dans la galerie lit le cache AVANT le réseau (#25143) : une image déjà affichée est dans le cache
 * disque de Coil (clé = URL), une vidéo déjà regardée entière dans celui de Media3. Rien n'est retéléchargé quand le
 * média est déjà là ; le reste vient du réseau, comme avant.
 */
class GalleryCacheSourceInitializer @Inject constructor(
    @ApplicationContext private val context: Context,
) : AppInitializer {

    override fun initialize() {
        GalleryMediaSaver.cachedSource = CachedMediaSource { url, mimeHint, target ->
            val video = GallerySaveTargetResolver.resolve(url, mimeHint).mimeType.startsWith("video/")
            if (video) copyVideo(url, target) else copyImage(url, target)
        }
    }

    @OptIn(ExperimentalCoilApi::class)
    private fun copyImage(url: String, target: File): Boolean {
        val snapshot = context.imageLoader.diskCache?.openSnapshot(url) ?: return false
        return snapshot.use { it.data.toFile().copyTo(target, overwrite = true).length() > 0L }
    }

    private fun copyVideo(url: String, target: File): Boolean {
        val cache = MeeshyMediaCache.get(context)
        if (!cache.isFullyCached(MediaCacheCategory.VIDEO, MediaCacheKey.of(url))) return false
        return cache.exporter(MediaCacheCategory.VIDEO).export(url, target) > 0L
    }
}

@Module
@InstallIn(SingletonComponent::class)
interface GalleryCacheSourceModule {
    @Binds
    @IntoSet
    fun galleryCacheSourceInitializer(impl: GalleryCacheSourceInitializer): AppInitializer
}
