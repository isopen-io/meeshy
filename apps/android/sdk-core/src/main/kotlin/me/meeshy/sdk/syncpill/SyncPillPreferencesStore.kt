package me.meeshy.sdk.syncpill

import android.content.Context
import android.content.SharedPreferences
import dagger.Binds
import dagger.Module
import dagger.hilt.InstallIn
import dagger.hilt.android.qualifiers.ApplicationContext
import dagger.hilt.components.SingletonComponent
import javax.inject.Inject
import javax.inject.Singleton
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import me.meeshy.sdk.model.syncpill.SyncPillPreferences

/**
 * CE QUE LA PASTILLE MONTRE, réglé sur l'appareil (#25340, miroir d'iOS `SyncPillPreferencesStore`). Un réglage LOCAL :
 * il ne change que l'affichage, jamais ce que le serveur envoie. Une clé absente vaut son défaut, donc un réglage
 * ajouté plus tard ne fait rien perdre des anciens.
 */
interface SyncPillPreferencesStore {
    val preferences: StateFlow<SyncPillPreferences>

    fun update(transform: (SyncPillPreferences) -> SyncPillPreferences)
}

/** Magasin volatil — tests et aperçus. */
class InMemorySyncPillPreferencesStore(initial: SyncPillPreferences = SyncPillPreferences.DEFAULTS) : SyncPillPreferencesStore {
    private val state = MutableStateFlow(initial)
    override val preferences: StateFlow<SyncPillPreferences> = state.asStateFlow()
    override fun update(transform: (SyncPillPreferences) -> SyncPillPreferences) {
        state.value = transform(state.value)
    }
}

@Singleton
class SharedPreferencesSyncPillPreferencesStore @Inject constructor(
    @ApplicationContext context: Context,
) : SyncPillPreferencesStore {

    private val file: SharedPreferences = context.applicationContext.getSharedPreferences(FILE_NAME, Context.MODE_PRIVATE)
    private val state = MutableStateFlow(read())

    override val preferences: StateFlow<SyncPillPreferences> = state.asStateFlow()

    override fun update(transform: (SyncPillPreferences) -> SyncPillPreferences) {
        val next = transform(state.value)
        if (next == state.value) return
        file.edit()
            .putBoolean(CONNECTION, next.showsConnection)
            .putBoolean(OUTBOX, next.showsOutbox)
            .putBoolean(CLOSE_ONES, next.showsCloseOnes)
            .putBoolean(GAME, next.showsGame)
            .putBoolean(TYPING_DIRECT, next.typingInDirect)
            .putBoolean(TYPING_GROUPS, next.typingInGroups)
            .putBoolean(TYPING_COMMUNITIES, next.typingInCommunities)
            .apply()
        state.value = next
    }

    private fun read(): SyncPillPreferences {
        val d = SyncPillPreferences.DEFAULTS
        return SyncPillPreferences(
            showsConnection = file.getBoolean(CONNECTION, d.showsConnection),
            showsOutbox = file.getBoolean(OUTBOX, d.showsOutbox),
            showsCloseOnes = file.getBoolean(CLOSE_ONES, d.showsCloseOnes),
            showsGame = file.getBoolean(GAME, d.showsGame),
            typingInDirect = file.getBoolean(TYPING_DIRECT, d.typingInDirect),
            typingInGroups = file.getBoolean(TYPING_GROUPS, d.typingInGroups),
            typingInCommunities = file.getBoolean(TYPING_COMMUNITIES, d.typingInCommunities),
        )
    }

    private companion object {
        const val FILE_NAME = "meeshy.sync-pill.v1"
        const val CONNECTION = "showsConnection"
        const val OUTBOX = "showsOutbox"
        const val CLOSE_ONES = "showsCloseOnes"
        const val GAME = "showsGame"
        const val TYPING_DIRECT = "typingInDirect"
        const val TYPING_GROUPS = "typingInGroups"
        const val TYPING_COMMUNITIES = "typingInCommunities"
    }
}

@Module
@InstallIn(SingletonComponent::class)
internal interface SyncPillPreferencesModule {
    @Binds
    fun bindStore(impl: SharedPreferencesSyncPillPreferencesStore): SyncPillPreferencesStore
}
