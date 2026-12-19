package me.meeshy.sdk.cache

import dagger.Binds
import dagger.Module
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import javax.inject.Inject
import javax.inject.Provider
import me.meeshy.core.database.MeeshyDatabase

/**
 * Ouvre la base locale chiffrée (clé lue au Keystore, puis SQLCipher) sur le fil qui l'appelle (#22012). Le démarrage
 * l'appelle hors du fil principal : la première lecture de la liste trouve la base déjà ouverte, au lieu de l'ouvrir
 * pendant l'injection de l'Application.
 */
public fun interface LocalDatabaseWarmUp {
    public fun open()
}

internal class MeeshyDatabaseWarmUp @Inject constructor(
    private val database: Provider<MeeshyDatabase>,
) : LocalDatabaseWarmUp {
    override fun open() {
        database.get()
    }
}

@Module
@InstallIn(SingletonComponent::class)
internal interface LocalDatabaseWarmUpModule {
    @Binds
    fun localDatabaseWarmUp(impl: MeeshyDatabaseWarmUp): LocalDatabaseWarmUp
}
