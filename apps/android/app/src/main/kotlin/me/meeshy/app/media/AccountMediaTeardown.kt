package me.meeshy.app.media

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
import me.meeshy.sdk.media.TypedMediaCache
import me.meeshy.sdk.model.mediacache.MediaCacheCategory
import me.meeshy.sdk.session.PerAccountCache
import me.meeshy.ui.component.media.AccountMediaWipe

/**
 * À la déconnexion ou au changement de compte, ce qui a été reçu avec le jeton du compte quitté quitte le disque : tronçons
 * audio et vidéo, fichiers entiers, documents, et débuts d'un téléchargement interrompu.
 */
class AccountMediaTeardown @Inject constructor(
    @ApplicationContext private val context: Context,
    private val files: TypedMediaCache,
) : PerAccountCache {
    override suspend fun clear() = withContext(Dispatchers.IO) {
        AccountMediaWipe.wipe(context)
        MediaCacheCategory.entries.forEach(files::clear)
    }
}

@Module
@InstallIn(SingletonComponent::class)
interface AccountMediaTeardownModule {
    @Binds
    @IntoSet
    fun accountMediaTeardown(impl: AccountMediaTeardown): PerAccountCache
}
