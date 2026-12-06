package me.meeshy.app.chat

import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.ProvidableCompositionLocal
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.ui.platform.LocalContext
import kotlinx.coroutines.delay
import me.meeshy.sdk.model.media.PlaybackSpeed
import me.meeshy.ui.component.bubble.BubbleAudio
import me.meeshy.ui.component.bubble.BubbleAudioPlayback
import me.meeshy.ui.component.bubble.BubbleCallbacks

/**
 * Le son de la bulle mise en avant par l'appui long (iOS `MessageOverlayMenu.playFromPreview`, #22515) : un seul
 * lecteur, celui de la bulle. Son ▶ se touche, la progression s'y affiche, et le menu ne porte que des actions.
 *
 * La DÉCISION (ce que chaque commande fait à la tête de lecture, chargement / prêt / fin, grille de vitesses) est la loi
 * pure [OverlayMediaTransport], réconciliée sur le moteur Media3 du fil par [OverlayAudioPreview] (#13862).
 */
internal class OverlayHeroAudio(val playback: BubbleAudioPlayback?, val callbacks: BubbleCallbacks) {
    companion object {
        /** Ce que la bulle de [attachmentId] affiche du [transport] : rien tant qu'aucun son n'a été lancé. */
        fun playback(attachmentId: String, transport: OverlayMediaTransport): BubbleAudioPlayback? {
            if (transport.currentUrl == null) return null
            return BubbleAudioPlayback(
                attachmentId = attachmentId,
                isPlaying = transport.isPlaying,
                isLoading = transport.isLoading,
                progress = transport.progress.toFloat(),
                timeLabel = transport.timeLabel(),
                currentSeconds = transport.currentSeconds,
                speed = PlaybackSpeed.fromRate(transport.playbackRate) ?: PlaybackSpeed.DEFAULT,
                durationSeconds = transport.durationSeconds.takeIf { transport.hasDuration } ?: 0.0,
            )
        }
    }
}

/** Le son de la bulle mise en avant, posé par [MessageActionsSheet] ; `null` hors de la surcouche. */
internal val LocalOverlayHeroAudio: ProvidableCompositionLocal<OverlayHeroAudio?> = compositionLocalOf { null }

/**
 * Le moteur qui lit [audio] depuis la bulle mise en avant. Il se libère quand la surcouche se ferme : la lecture
 * lancée depuis l'aperçu s'arrête avec lui, comme sur iOS (`stopPreviewPlayback`).
 */
@Composable
internal fun rememberOverlayHeroAudio(audio: BubbleAudio, isProtected: Boolean): OverlayHeroAudio? {
    val url = audio.url ?: return null
    val context = LocalContext.current
    val state = remember(url) { mutableStateOf(OverlayMediaTransport.idle()) }
    val preview = remember(url, isProtected) { OverlayAudioPreview(ExoVoiceNoteEngine(context), isProtected) { state.value = it } }
    val transport = state.value

    DisposableEffect(preview) { onDispose { preview.release() } }

    LaunchedEffect(preview, transport.isPlaying) {
        while (preview.transport.isPlaying) {
            preview.tick()
            delay(TICK_MS)
        }
    }

    val callbacks = remember(preview, url, audio.attachmentId) {
        BubbleCallbacks(
            onAudioClick = { clicked -> if (clicked.attachmentId == audio.attachmentId) preview.toggle(url) },
            onAudioSeekFraction = { clicked, fraction -> if (clicked.attachmentId == audio.attachmentId) preview.seek(fraction) },
            onAudioCycleSpeed = { preview.cycleRate() },
        )
    }
    return OverlayHeroAudio(OverlayHeroAudio.playback(audio.attachmentId, transport), callbacks)
}

private const val TICK_MS = 100L
