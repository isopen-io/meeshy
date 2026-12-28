package me.meeshy.sdk.chat

import android.content.Context
import androidx.datastore.preferences.core.PreferenceDataStoreFactory
import androidx.datastore.preferences.preferencesDataStoreFile
import dagger.Module
import dagger.Provides
import dagger.hilt.InstallIn
import dagger.hilt.android.qualifiers.ApplicationContext
import dagger.hilt.components.SingletonComponent
import dagger.multibindings.IntoSet
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.serialization.json.Json
import me.meeshy.sdk.session.PerAccountCache
import javax.inject.Singleton

@Module
@InstallIn(SingletonComponent::class)
internal object ComposeLanguageMemoryModule {

    @Provides
    @Singleton
    fun composeLanguageMemoryStore(@ApplicationContext context: Context, json: Json): ComposeLanguageMemoryStore {
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
        val dataStore = PreferenceDataStoreFactory.create(scope = scope) {
            context.preferencesDataStoreFile("meeshy_compose_language_memory")
        }
        return DataStoreComposeLanguageMemoryStore(dataStore, json)
    }

    @Provides
    @IntoSet
    fun composeLanguageMemoryPerAccount(store: ComposeLanguageMemoryStore): PerAccountCache = store
}
