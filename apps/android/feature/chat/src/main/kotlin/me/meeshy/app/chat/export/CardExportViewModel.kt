package me.meeshy.app.chat.export

import androidx.lifecycle.ViewModel
import dagger.hilt.android.lifecycle.HiltViewModel
import java.io.File
import javax.inject.Inject
import me.meeshy.sdk.audioedit.AudioEditEngine
import me.meeshy.sdk.model.audioedit.AudioEditError
import me.meeshy.sdk.model.audioedit.AudioEditOperation
import me.meeshy.sdk.model.imagine.CardClipWindow
import me.meeshy.sdk.playback.PlaybackCoordinator
import me.meeshy.sdk.preferences.UserPreferencesManager
import me.meeshy.sdk.session.SessionRepository
import me.meeshy.sdk.waveform.WaveformRepository

/** Ce que l'atelier demande à l'appareil. */
internal interface CardExportTools {
    val prefersLinkPreviews: Boolean

    /** L'onde d'un son, de 0 à 1 ; vide quand il ne se lit pas. */
    suspend fun levels(sound: File): List<Double>

    /** Le son du passage, seul et en AAC, dans [directory] ; `null` : le média est muet. */
    suspend fun passage(source: File, window: CardClipWindow, total: Double, directory: File): File?
}

/** Qui exporte — le nom et le pseudo qui signent la carte et son filigrane —, le silence que l'atelier demande en s'ouvrant, et ses outils. */
@HiltViewModel
class CardExportViewModel @Inject constructor(
    private val sessionRepository: SessionRepository,
    private val playback: PlaybackCoordinator,
    private val preferences: UserPreferencesManager,
    private val waveforms: WaveformRepository,
    private val audio: AudioEditEngine,
) : ViewModel() {
    val viewer: CardViewer
        get() = sessionRepository.currentUser.value.let { me ->
            CardViewer(id = me?.id, displayName = me?.displayName, username = me?.username)
        }

    fun silencePlayback() = playback.stopAll()

    internal val tools: CardExportTools = object : CardExportTools {
        override val prefersLinkPreviews: Boolean get() = preferences.message.value.linkPreviewEnabled

        override suspend fun levels(sound: File): List<Double> = waveforms.levels(sound.path, LEVELS).values.map { it.toDouble() }

        override suspend fun passage(source: File, window: CardClipWindow, total: Double, directory: File): File? = try {
            audio.apply(AudioEditOperation.Trim(window.start, window.end), source, total, directory)
        } catch (_: AudioEditError.NoAudioTrack) {
            null
        }
    }

    private companion object {
        const val LEVELS = 256
    }
}
