package me.meeshy.sdk.di

import dagger.Binds
import dagger.Module
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import dagger.multibindings.IntoSet
import me.meeshy.sdk.sync.RealtimeCacheApplier
import me.meeshy.sdk.sync.TranslationFailureApplier

/** Les échecs de traduction (état de bulle). */
@Module
@InstallIn(SingletonComponent::class)
internal interface TranslationRealtimeModule {
    @Binds
    @IntoSet
    fun bindFailureApplier(applier: TranslationFailureApplier): RealtimeCacheApplier
}
