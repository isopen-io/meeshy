package me.meeshy.sdk.net

import dagger.Module
import dagger.Provides
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import okhttp3.OkHttpClient
import javax.inject.Provider
import javax.inject.Singleton

/** Le renouvellement de session en un seul vol et l'état de transition, en singletons. */
@Module
@InstallIn(SingletonComponent::class)
internal object SessionRefresherModule {

    @Provides
    @Singleton
    fun providesSessionTransitionFlags(): SessionTransitionFlags = SessionTransitionFlags()

    @Provides
    @Singleton
    fun providesSessionRefresher(
        tokenStore: TokenStore,
        transition: SessionTransitionFlags,
        config: MeeshyConfig,
        client: Provider<OkHttpClient>,
    ): SessionRefresher {
        val renewal by lazy { MeeshyApi.renewalApi(config, client.get()) }
        return MeeshyApi.sessionRefresher(tokenStore, transition) { renewal }
    }
}
