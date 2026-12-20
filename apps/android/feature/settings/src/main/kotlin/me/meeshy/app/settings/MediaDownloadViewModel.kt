package me.meeshy.app.settings

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch
import me.meeshy.sdk.media.CaptureSavePolicyStore
import me.meeshy.sdk.media.GalleryAutoSaveStore
import me.meeshy.sdk.media.InMemoryGalleryAutoSaveStore
import me.meeshy.sdk.media.MediaDownloadPreferencesStore
import me.meeshy.sdk.media.OutgoingPhotoLocationStore
import me.meeshy.sdk.model.AutoDownloadPolicy
import me.meeshy.sdk.model.GalleryAutoSaveSettings
import me.meeshy.sdk.model.MediaDownloadPreferences
import me.meeshy.sdk.model.MediaKind
import me.meeshy.sdk.model.PrivacyPreferences
import me.meeshy.sdk.model.PrivacyToggle
import me.meeshy.sdk.model.composer.capture.CaptureRenderedSaveMode
import me.meeshy.sdk.model.composer.capture.CaptureSavePolicy
import javax.inject.Inject

/** Immutable UI state for the media-auto-download settings screen (feature-parity §L). */
data class MediaDownloadUiState(
    val preferences: MediaDownloadPreferences = MediaDownloadPreferences(),
    val capturePolicy: CaptureSavePolicy = CaptureSavePolicy.Standard,
    val keepsPhotoLocation: Boolean = OutgoingPhotoLocationStore.STANDARD,
    /** `privacy.saveMediaToGallery` (#14640) : la préférence SERVEUR, la même que Réglages › Confidentialité. */
    val savesMediaToGallery: Boolean = PrivacyPreferences().saveMediaToGallery,
    /** #25143 : l'enregistrement automatique se règle par type, coupé par défaut. */
    val autoSave: GalleryAutoSaveSettings = GalleryAutoSaveSettings(),
)

/**
 * Drives the media-auto-download settings screen. The durable [MediaDownloadPreferencesStore]
 * is the single source of truth: this ViewModel mirrors its persisted block into an immutable
 * [MediaDownloadUiState] (so a policy change repaints instantly and the persisted choice paints
 * on cold start without a flash), and writes a per-kind change back through the store —
 * `withPolicy` sets exactly the chosen kind, never clobbering the others. A re-selection of the
 * kind's current policy is an inert no-op.
 */
@HiltViewModel
class MediaDownloadViewModel @Inject constructor(
    private val store: MediaDownloadPreferencesStore,
    private val captureStore: CaptureSavePolicyStore,
    private val locationStore: OutgoingPhotoLocationStore,
    private val privacy: PrivacyToggleWriter,
    private val galleryAutoSave: GalleryAutoSaveStore = InMemoryGalleryAutoSaveStore(),
) : ViewModel() {

    val state: StateFlow<MediaDownloadUiState> =
        combine(
            store.preferences,
            captureStore.policy,
            locationStore.keepsLocation,
            privacy.preferences,
            galleryAutoSave.settings,
        ) { prefs, capture, keepsLocation, privacyPrefs, autoSave ->
            MediaDownloadUiState(
                preferences = prefs,
                capturePolicy = capture,
                keepsPhotoLocation = keepsLocation,
                savesMediaToGallery = privacyPrefs.saveMediaToGallery,
                autoSave = GalleryAutoSaveSettings.resolve(autoSave, privacyPrefs.saveMediaToGallery),
            )
        }
            .stateIn(
                scope = viewModelScope,
                started = SharingStarted.Eagerly,
                initialValue = MediaDownloadUiState(
                    preferences = store.preferences.value,
                    capturePolicy = captureStore.policy.value,
                    keepsPhotoLocation = locationStore.keepsLocation.value,
                    savesMediaToGallery = privacy.preferences.value.saveMediaToGallery,
                    autoSave = GalleryAutoSaveSettings.resolve(
                        galleryAutoSave.settings.value,
                        privacy.preferences.value.saveMediaToGallery,
                    ),
                ),
            )

    fun setPolicy(kind: MediaKind, policy: AutoDownloadPolicy) {
        // Read the base *inside* the launch so back-to-back edits on different kinds
        // serialize through viewModelScope and never clobber each other's write.
        viewModelScope.launch {
            val current = store.preferences.value
            if (current.policy(kind) == policy) return@launch
            store.setPreferences(current.withPolicy(kind, policy))
        }
    }

    /** Réglages › Médias › « Enregistrer l'original » : off par défaut. */
    fun setSavesOriginal(enabled: Boolean) {
        viewModelScope.launch {
            val current = captureStore.policy.value
            if (current.savesOriginal == enabled) return@launch
            captureStore.setPolicy(current.copy(savesOriginal = enabled))
        }
    }

    /** « Enregistrer la version avec effets et cadre » : activé = à la validation, sinon à la demande. */
    fun setRenderedAutomatic(automatic: Boolean) {
        viewModelScope.launch {
            val mode = if (automatic) CaptureRenderedSaveMode.AUTOMATIC else CaptureRenderedSaveMode.MANUAL
            val current = captureStore.policy.value
            if (current.renderedMode == mode) return@launch
            captureStore.setPolicy(current.copy(renderedMode = mode))
        }
    }

    /** Réglages › Médias › « Enregistrer dans la galerie » : la même préférence serveur que Confidentialité (#14640). */
    fun setSaveMediaToGallery(enabled: Boolean) {
        viewModelScope.launch { privacy.set(PrivacyToggle.SAVE_MEDIA_TO_GALLERY, enabled) }
    }

    /**
     * Réglages › Médias › « Enregistrer les photos / vidéos reçues » (#25143) : le choix de ce type, et
     * `privacy.saveMediaToGallery` — le même interrupteur côté serveur — suit : actif tant qu'un type l'est.
     */
    fun setAutoSave(kind: MediaKind, enabled: Boolean) {
        viewModelScope.launch {
            val current = GalleryAutoSaveSettings.resolve(galleryAutoSave.settings.value, privacy.preferences.value.saveMediaToGallery)
            val next = current.withKind(kind, enabled)
            if (next == current && galleryAutoSave.settings.value != null) return@launch
            galleryAutoSave.set(next)
            privacy.set(PrivacyToggle.SAVE_MEDIA_TO_GALLERY, next.serverSwitch)
        }
    }

    /** Réglages › Médias › « Conserver le lieu des photos » : désactivé par défaut, comme iOS (#11247). */
    fun setKeepsPhotoLocation(enabled: Boolean) {
        viewModelScope.launch {
            if (locationStore.keepsLocation.value == enabled) return@launch
            locationStore.setKeepsLocation(enabled)
        }
    }
}
