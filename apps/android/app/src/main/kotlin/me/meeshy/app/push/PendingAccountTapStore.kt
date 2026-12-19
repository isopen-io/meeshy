package me.meeshy.app.push

import android.content.Context
import dagger.Binds
import dagger.Module
import dagger.hilt.InstallIn
import dagger.hilt.android.qualifiers.ApplicationContext
import dagger.hilt.components.SingletonComponent
import kotlinx.serialization.json.Json
import me.meeshy.sdk.model.push.PendingAccountTap
import javax.inject.Inject
import javax.inject.Singleton

/**
 * L'attente d'un toucher de bannière d'un autre compte (#21303) : la bascule relance le processus (ADR-034), la
 * destination visée l'attend donc sur disque, et se lit UNE fois.
 */
interface PendingAccountTapStore {
    fun save(pending: PendingAccountTap)

    /** Lire vide l'attente. */
    fun take(): PendingAccountTap?

    fun clear()
}

/** Volatile — pour les tests. */
class InMemoryPendingAccountTapStore(private val onSave: (PendingAccountTap) -> Unit = {}) : PendingAccountTapStore {
    private var held: PendingAccountTap? = null

    override fun save(pending: PendingAccountTap) {
        held = pending
        onSave(pending)
    }

    override fun take(): PendingAccountTap? = held.also { held = null }

    override fun clear() {
        held = null
    }
}

/**
 * Sur disque, écrit SYNCHRONIQUEMENT (`commit`) : la relance qui suit tue le processus aussitôt, une écriture
 * différée (`apply`) pourrait ne jamais atteindre le disque. Une entrée illisible se lit comme aucune attente.
 */
@Singleton
class SharedPrefsPendingAccountTapStore @Inject constructor(@ApplicationContext context: Context) : PendingAccountTapStore {
    private val prefs = context.getSharedPreferences(FILE_NAME, Context.MODE_PRIVATE)
    private val json = Json { ignoreUnknownKeys = true }

    override fun save(pending: PendingAccountTap) {
        prefs.edit().putString(KEY, json.encodeToString(PendingAccountTap.serializer(), pending)).commit()
    }

    override fun take(): PendingAccountTap? {
        val raw = prefs.getString(KEY, null) ?: return null
        clear()
        return runCatching { json.decodeFromString(PendingAccountTap.serializer(), raw) }.getOrNull()
    }

    override fun clear() {
        prefs.edit().remove(KEY).commit()
    }

    private companion object {
        const val FILE_NAME = "meeshy_pending_account_tap"
        const val KEY = "pending"
    }
}

@Module
@InstallIn(SingletonComponent::class)
internal interface PendingAccountTapModule {
    @Binds
    fun bindPendingAccountTapStore(store: SharedPrefsPendingAccountTapStore): PendingAccountTapStore

    @Binds
    fun bindAccountSwitchPort(port: LiveAccountSwitch): AccountSwitchPort
}
