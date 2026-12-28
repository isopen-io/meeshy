package me.meeshy.sdk.net

import dagger.Module
import dagger.Provides
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import dagger.multibindings.IntoSet
import javax.inject.Singleton

/** Monte les lectures gardées dans le client HTTP partagé ; `:sdk-core` vide la MÊME mémoire à la fermeture du compte. */
@Module
@InstallIn(SingletonComponent::class)
internal object KeptReadModule {

    @Provides
    @Singleton
    fun providesKeptReadMemory(): KeptReadMemory = KeptReadMemory()

    @Provides
    @IntoSet
    fun providesKeptReadContributor(memory: KeptReadMemory): HttpClientContributor = memory.contributor()
}
