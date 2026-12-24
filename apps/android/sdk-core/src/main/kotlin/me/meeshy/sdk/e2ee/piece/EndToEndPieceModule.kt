package me.meeshy.sdk.e2ee.piece

import android.content.Context
import dagger.Binds
import dagger.Lazy
import dagger.Module
import dagger.Provides
import dagger.hilt.InstallIn
import dagger.hilt.android.qualifiers.ApplicationContext
import dagger.hilt.components.SingletonComponent
import dagger.multibindings.IntoSet
import java.io.File
import javax.inject.Singleton
import me.meeshy.sdk.media.TusUploadRepository
import me.meeshy.sdk.net.MediaDownloadClient
import me.meeshy.sdk.net.MeeshyConfig
import me.meeshy.sdk.session.PerAccountCache
import okhttp3.OkHttpClient

/** Le magasin des pièces e2ee au graphe, et sa purge à la déconnexion ou au changement de compte. */
@Module
@InstallIn(SingletonComponent::class)
internal interface EndToEndPieceModule {
    @Binds
    @IntoSet
    fun pieceTeardown(store: EndToEndPieceStore): PerAccountCache

    companion object {
        @Provides
        @Singleton
        fun providesEndToEndPieceStore(
            @ApplicationContext context: Context,
            config: MeeshyConfig,
            @MediaDownloadClient client: Lazy<OkHttpClient>,
        ): EndToEndPieceStore = EndToEndPieceStore(
            directory = File(context.cacheDir, EndToEndPieceStore.DIRECTORY),
            authority = context.packageName + EndToEndPieceStore.AUTHORITY_SUFFIX,
            apiBaseUrl = { config.apiBaseUrl },
            client = { client.get() },
        )

        @Provides
        @Singleton
        fun providesEndToEndPieceSealing(@ApplicationContext context: Context, uploads: TusUploadRepository): EndToEndPieceSealing =
            EndToEndPieceSealing(File(context.cacheDir, EndToEndPieceSealing.DIRECTORY), TusSealedBlobDeposit(uploads))

        @Provides
        @Singleton
        fun providesServedOriginals(config: MeeshyConfig, @MediaDownloadClient client: Lazy<OkHttpClient>): ServedOriginals =
            HttpServedOriginals(apiBaseUrl = { config.apiBaseUrl }, client = { client.get() })
    }
}
