package me.meeshy.sdk.voice

import javax.inject.Inject
import javax.inject.Singleton
import kotlinx.coroutines.CancellationException
import me.meeshy.sdk.audio.AudioPreferencesStore
import me.meeshy.sdk.audio.AudioPreferencesSyncRepository
import me.meeshy.sdk.model.voice.ConsentPurpose
import me.meeshy.sdk.net.NetworkResult

interface VoiceConsentGateProviding {
    val isKnownGranted: Boolean

    /** `true` si le consentement MANQUE ; `false` sur toute erreur (fail-safe : jamais de fausse alerte). */
    suspend fun fetchMissing(): Boolean

    /** Accorde le traitement de la voix (`voice-data`), rien de plus ; lève si la passerelle ne le confirme pas. */
    suspend fun grant()
}

class VoiceConsentNotGrantedException(message: String) : Exception(message)

/**
 * L'accord que la transcription exige (`voice-data`), lu et octroyé — miroir de `VoiceConsentGate` (iOS, #26306) : le magasin
 * des consentements CONFIRMÉS d'abord, la relecture de `GET /me/consents` ensuite. Le profil vocal et le clonage se
 * demandent à part, depuis la configuration de la voix : ni l'octroi ni le « manque » ne les regardent.
 */
@Singleton
class VoiceConsentGate @Inject constructor(
    private val consents: ConsentsRepository,
    private val store: GrantedConsentsStore,
    private val audioPreferences: AudioPreferencesStore,
    private val audioSync: AudioPreferencesSyncRepository,
) : VoiceConsentGateProviding {

    override val isKnownGranted: Boolean
        get() = ConsentPurpose.VOICE_DATA in store.granted.value

    override suspend fun fetchMissing(): Boolean {
        if (isKnownGranted) return false
        return missing {
            when (val read = consents.refresh()) {
                is NetworkResult.Success -> ConsentPurpose.VOICE_DATA in read.data
                is NetworkResult.Failure -> throw FetchFailed()
            }
        }
    }

    override suspend fun grant() {
        when (val result = consents.grant(ConsentPurpose.VOICE_DATA)) {
            is NetworkResult.Failure -> throw VoiceConsentNotGrantedException(result.error.message)
            is NetworkResult.Success -> enableTranscription()
        }
    }

    /**
     * La demande qui suit l'accord relit ce réglage côté serveur : coupé jusqu'ici, il s'écrit AVANT de rendre la main, sans
     * attendre la file. La file garde l'écriture durable ; une écriture directe en échec ne retire pas l'accord.
     */
    private suspend fun enableTranscription() {
        val before = audioPreferences.preferences.value
        val updated = before.copy(transcriptionEnabled = true, audioTranslationEnabled = true)
        audioPreferences.setPreferences(updated)
        audioSync.enqueueSync(updated)
        if (!before.transcriptionEnabled) audioSync.pushNow(updated)
    }

    private class FetchFailed : Exception()

    companion object {
        /** Pure : transforme un relevé de `hasConsent` en « manque », fail-safe à `false` sur toute erreur. */
        suspend fun missing(fetchHasConsent: suspend () -> Boolean): Boolean =
            try {
                !fetchHasConsent()
            } catch (cancellation: CancellationException) {
                throw cancellation
            } catch (_: Exception) {
                false
            }
    }
}
