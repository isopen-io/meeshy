package me.meeshy.sdk.media

import androidx.datastore.core.DataStore
import androidx.datastore.preferences.core.Preferences
import androidx.datastore.preferences.core.booleanPreferencesKey
import androidx.datastore.preferences.core.edit
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.stateIn
import me.meeshy.sdk.model.GalleryAutoSaveSettings

/**
 * Le choix, par type, de l'enregistrement automatique des médias reçus (#25143). `null` tant que l'utilisateur n'a
 * rien choisi : l'ancien interrupteur unique du serveur vaut alors pour les deux types
 * ([GalleryAutoSaveSettings.resolve]).
 */
public interface GalleryAutoSaveStore {
    public val settings: StateFlow<GalleryAutoSaveSettings?>

    public suspend fun set(settings: GalleryAutoSaveSettings)
}

public class InMemoryGalleryAutoSaveStore(initial: GalleryAutoSaveSettings? = null) : GalleryAutoSaveStore {
    private val state = MutableStateFlow(initial)
    override val settings: StateFlow<GalleryAutoSaveSettings?> = state.asStateFlow()

    override suspend fun set(settings: GalleryAutoSaveSettings) {
        state.value = settings
    }
}

public class DataStoreGalleryAutoSaveStore(
    private val dataStore: DataStore<Preferences>,
    scope: CoroutineScope,
) : GalleryAutoSaveStore {

    override val settings: StateFlow<GalleryAutoSaveSettings?> =
        dataStore.data
            .map { prefs ->
                val photos = prefs[PHOTOS]
                val videos = prefs[VIDEOS]
                if (photos == null && videos == null) null else GalleryAutoSaveSettings(photos ?: false, videos ?: false)
            }
            .stateIn(scope, SharingStarted.Eagerly, null)

    override suspend fun set(settings: GalleryAutoSaveSettings) {
        dataStore.edit { prefs ->
            prefs[PHOTOS] = settings.photos
            prefs[VIDEOS] = settings.videos
        }
    }

    private companion object {
        private val PHOTOS = booleanPreferencesKey("meeshy.gallery.autoSavePhotos")
        private val VIDEOS = booleanPreferencesKey("meeshy.gallery.autoSaveVideos")
    }
}
