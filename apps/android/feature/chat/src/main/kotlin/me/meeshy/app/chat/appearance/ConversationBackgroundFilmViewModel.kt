package me.meeshy.app.chat.appearance

import android.content.Context
import androidx.annotation.OptIn
import androidx.lifecycle.ViewModel
import androidx.media3.common.util.UnstableApi
import dagger.Module
import dagger.Provides
import dagger.hilt.InstallIn
import dagger.hilt.android.lifecycle.HiltViewModel
import dagger.hilt.android.qualifiers.ApplicationContext
import dagger.hilt.components.SingletonComponent
import javax.inject.Inject
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import me.meeshy.sdk.attachment.AttachmentRepository
import me.meeshy.sdk.call.CallNetworkPathMonitor
import me.meeshy.sdk.media.MediaDownloadPreferencesStore
import me.meeshy.sdk.media.NetworkConditionMonitor
import me.meeshy.sdk.model.mediacache.MediaCacheCategory
import me.meeshy.sdk.net.MeeshyConfig
import me.meeshy.ui.component.media.MeeshyMediaCache

/**
 * Le film du fond vidéo d'un fil (#26356), branché sur les services de l'app. L'économie de données se lit du système : un
 * lien compté ne dit pas à lui seul que la personne économise.
 */
@HiltViewModel
internal class ConversationBackgroundFilmViewModel @Inject constructor(
    cache: BackgroundFilmCache,
    attachments: AttachmentRepository,
    network: NetworkConditionMonitor,
    downloads: MediaDownloadPreferencesStore,
    paths: CallNetworkPathMonitor,
    config: MeeshyConfig,
) : ViewModel(),
    BackgroundFilms by BackgroundFilmLoader(
        cache = cache,
        address = attachments::address,
        condition = network.condition,
        preferences = downloads.preferences,
        dataSaver = paths.paths.map { it.isConstrained }.distinctUntilChanged(),
        apiBaseUrl = config.apiBaseUrl,
    )

@Module
@InstallIn(SingletonComponent::class)
internal object BackgroundFilmCacheModule {

    @Provides
    @OptIn(UnstableApi::class)
    fun cache(@ApplicationContext context: Context): BackgroundFilmCache = object : BackgroundFilmCache {
        override suspend fun isOnDevice(address: String): Boolean =
            MeeshyMediaCache.get(context).isOnDevice(MediaCacheCategory.VIDEO, address)

        override suspend fun fetch(address: String, identity: String): Boolean =
            MeeshyMediaCache.get(context).prefetch(MediaCacheCategory.VIDEO, address, identity)
    }
}
