package me.meeshy.sdk.kernel

import android.content.Context
import dagger.Module
import dagger.Provides
import dagger.hilt.InstallIn
import dagger.hilt.android.qualifiers.ApplicationContext
import dagger.hilt.components.SingletonComponent
import dagger.multibindings.IntoSet
import javax.inject.Inject
import javax.inject.Singleton
import me.meeshy.core.kernel.scenes.KernelSceneMediaProviding
import me.meeshy.core.kernel.scenes.SceneLibraryMemory
import me.meeshy.core.kernel.scenes.SceneMediaCache
import me.meeshy.core.kernel.scenes.SceneSource
import me.meeshy.sdk.composer.SharedPrefsSceneLibraryMemory
import me.meeshy.sdk.net.MeeshyConfig
import me.meeshy.sdk.session.PerAccountCache
import me.meeshy.sdk.session.SessionRepository

/**
 * La source « Scènes » (`GET /me/media-library`) pour les hôtes qui la montrent — l'espace Meeshy du panneau
 * d'ajout, la feuille Sources. Chaque hôte tient SA source ; le cache, lui, est partagé et rangé par compte. Rangée
 * dans `:sdk-core`, à côté du transport qui sert la route : tout module d'écran l'injecte sans arête vers
 * `:feature:kernel` (ADR-033, relecture de la PR #24478).
 */
class KernelSceneSources @Inject constructor(
    private val scenes: KernelSceneMediaProviding,
    private val cache: SceneMediaCache,
    private val session: SessionRepository,
    private val memory: SceneLibraryMemory,
) {
    fun source(): SceneSource = SceneSource(scenes, cache, owner = { session.currentUserId }, memory = memory)
}

@Module
@InstallIn(SingletonComponent::class)
internal object KernelScenesModule {
    @Provides
    @Singleton
    fun provideSceneMediaCache(): SceneMediaCache = SceneMediaCache()

    @Provides
    @Singleton
    fun provideSceneLibraryMemory(@ApplicationContext context: Context, config: MeeshyConfig): SceneLibraryMemory =
        SharedPrefsSceneLibraryMemory(context, config.serverOrigin)

    /** À la déconnexion, la mémoire des scènes du compte sortant s'efface avec les autres caches du compte. */
    @Provides
    @IntoSet
    fun provideSceneMediaAccountCache(cache: SceneMediaCache): PerAccountCache = object : PerAccountCache {
        override suspend fun clear() = cache.purge()
    }
}
