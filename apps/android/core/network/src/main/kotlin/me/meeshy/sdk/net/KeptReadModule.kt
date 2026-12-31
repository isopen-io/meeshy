package me.meeshy.sdk.net

import dagger.Lazy
import dagger.Module
import dagger.Provides
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import dagger.multibindings.IntoSet
import javax.inject.Singleton

/**
 * Monte les lectures gardées dans le client HTTP partagé ; `:sdk-core` vide la MÊME mémoire à la fermeture du compte, et range
 * les plus rouvertes d'un lancement à l'autre ([KeptReadShelf]).
 */
@Module
@InstallIn(SingletonComponent::class)
internal object KeptReadModule {

    @Provides
    @Singleton
    fun providesKeptReadMemory(): KeptReadMemory = KeptReadMemory()

    @Provides
    @IntoSet
    fun providesKeptReadContributor(memory: KeptReadMemory, shelf: Lazy<KeptReadShelf>): HttpClientContributor =
        memory.contributor(shelf::get)
}
