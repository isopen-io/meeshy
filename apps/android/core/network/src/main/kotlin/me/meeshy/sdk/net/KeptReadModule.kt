package me.meeshy.sdk.net

import dagger.Module
import dagger.Provides
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import dagger.multibindings.IntoSet

/** Contribue [KeptReadInterceptor] au client HTTP partagé, après tout ce qui personnalise la requête. */
@Module
@InstallIn(SingletonComponent::class)
internal object KeptReadModule {

    @Provides
    @IntoSet
    fun providesKeptReadContributor(): HttpClientContributor =
        HttpClientContributor.of("kept-reads", HttpPriority.KEPT_READS) { it.addInterceptor(KeptReadInterceptor()) }
}
