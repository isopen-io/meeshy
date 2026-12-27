package me.meeshy.app.audio

import dagger.Binds
import dagger.Module
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import dagger.multibindings.IntoSet
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch
import me.meeshy.app.startup.AppInitializer
import me.meeshy.sdk.preferences.PreferencesSyncCoordinator
import me.meeshy.sdk.session.SessionRepository
import javax.inject.Inject

/**
 * Relit les préférences à chaque compte inscrit qui s'ouvre, pour que la bulle d'un vocal reçu suive
 * `audio.autoTranscribeIncoming` sans attendre l'ouverture des Réglages. La lecture est celle que la
 * socket et le premier plan partagent : elle ne s'ajoute pas à la leur (#26646). Un invité de lien n'a
 * pas de bloc de préférences : il n'est pas relu.
 */
class AudioPreferencesSessionRefreshInitializer @Inject constructor(
    private val preferences: PreferencesSyncCoordinator,
    private val session: SessionRepository,
) : AppInitializer {
    override fun initialize() {
        CoroutineScope(SupervisorJob() + Dispatchers.IO).launch {
            preferences.hydrateOnEachAccount(
                session.currentUser.map { user -> user?.takeUnless { it.isAnonymous == true }?.id },
            )
        }
    }
}

@Module
@InstallIn(SingletonComponent::class)
interface AudioPreferencesSessionRefreshModule {
    @Binds
    @IntoSet
    fun audioPreferencesSessionRefreshInitializer(impl: AudioPreferencesSessionRefreshInitializer): AppInitializer
}
