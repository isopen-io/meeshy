package me.meeshy.app.startup

import dagger.hilt.EntryPoint
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import me.meeshy.sdk.cache.LocalDatabaseWarmUp
import timber.log.Timber

/**
 * #22012 — ouvre la base locale chiffrée (clé Keystore, puis SQLCipher) sur un fil à elle, dès `attachBaseContext`.
 * L'injection de l'Application la demandait sur le fil principal (le profil du S8 y mettait le quart de l'injection) :
 * elle la trouve désormais ouverte, ou attend la fin d'une ouverture déjà lancée. Rien d'autre ne change de moment ni
 * de fil : le même singleton, la même ouverture, plus tôt et ailleurs.
 */
internal object EarlyDatabaseWarmUp {
    private const val THREAD_NAME = "meeshy-db-warmup"

    fun start(open: () -> Unit, spawn: (Runnable) -> Unit = { Thread(it, THREAD_NAME).start() }) {
        spawn(
            Runnable {
                runCatching(open).onFailure { Timber.w(it, "base locale illisible au préchauffage") }
            },
        )
    }
}

@EntryPoint
@InstallIn(SingletonComponent::class)
internal interface DatabaseWarmUpEntryPoint {
    fun localDatabaseWarmUp(): LocalDatabaseWarmUp
}
