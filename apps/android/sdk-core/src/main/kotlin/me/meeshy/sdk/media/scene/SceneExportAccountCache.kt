package me.meeshy.sdk.media.scene

import android.content.Context
import dagger.Binds
import dagger.Module
import dagger.hilt.InstallIn
import dagger.hilt.android.qualifiers.ApplicationContext
import dagger.hilt.components.SingletonComponent
import dagger.multibindings.IntoSet
import javax.inject.Inject
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import me.meeshy.sdk.session.PerAccountCache

/** Les rendus de scènes d'un compte partent avec lui : aucun ne reste lisible sous le suivant. */
public class SceneExportAccountCache @Inject constructor(@ApplicationContext private val context: Context) : PerAccountCache {
    override suspend fun clear() {
        withContext(Dispatchers.IO) { SceneExportFiles.sweep(context.cacheDir) }
    }
}

@Module
@InstallIn(SingletonComponent::class)
public interface SceneExportAccountCacheModule {
    @Binds
    @IntoSet
    public fun bindAccountCache(cache: SceneExportAccountCache): PerAccountCache
}
