package me.meeshy.sdk.session

import dagger.Module
import dagger.Provides
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import dagger.multibindings.IntoSet
import me.meeshy.sdk.net.KeptReadMemory

/**
 * Les lectures gardées du compte (fil, commentaires, post, stickers) partent avec lui (#26655), à la déconnexion comme au
 * changement de compte.
 */
@Module
@InstallIn(SingletonComponent::class)
internal object KeptReadAccountCacheModule {

    @Provides
    @IntoSet
    fun provideKeptReadAccountCache(memory: KeptReadMemory): PerAccountCache = object : PerAccountCache {
        override suspend fun clear() = memory.clear()
    }
}
