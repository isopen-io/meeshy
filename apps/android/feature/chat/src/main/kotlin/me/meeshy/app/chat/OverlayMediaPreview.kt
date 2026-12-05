package me.meeshy.app.chat

import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import kotlinx.coroutines.delay
import me.meeshy.sdk.model.media.MediaPlayerContext
import me.meeshy.sdk.model.media.PlaybackSpeed
import me.meeshy.ui.component.audio.AudioPlayerActions
import me.meeshy.ui.component.audio.AudioPlayerState
import me.meeshy.ui.component.audio.AudioPlayerView
import me.meeshy.ui.component.bubble.BubbleAudio

/**
 * L'aperçu audio interactif du menu d'appui long : le lecteur partagé ([AudioPlayerView]) — bouton cerclé de son
 * avancement, pourcentage à midi, temps écoulé à contour au centre de l'onde, puce de vitesse.
 *
 * La DÉCISION (ce que chaque commande fait à la tête de lecture, chargement / prêt / fin, grille de vitesses) est la loi
 * pure [OverlayMediaTransport], réconciliée sur le moteur Media3 du fil par [OverlayAudioPreview] (#13862) ; ce
 * composable n'est que la colle. Sa grille de vitesses est celle de [PlaybackSpeed] : la puce n'affiche jamais une
 * vitesse que le moteur ne joue pas.
 */
@Composable
internal fun OverlayMediaPreview(
    audio: BubbleAudio,
    isProtected: Boolean,
    accentColor: Color,
    modifier: Modifier = Modifier,
) {
    val url = audio.url ?: return
    val context = LocalContext.current
    val state = remember(url) { mutableStateOf(OverlayMediaTransport.idle()) }
    val preview = remember(url, isProtected) { OverlayAudioPreview(ExoVoiceNoteEngine(context), isProtected) { state.value = it } }
    val transport = state.value

    DisposableEffect(preview) { onDispose { preview.release() } }

    LaunchedEffect(preview, transport.isPlaying) {
        while (preview.transport.isPlaying) {
            preview.tick()
            delay(100)
        }
    }

    val declaredSeconds = (audio.durationSeconds ?: 0).toDouble()
    val actions = remember(preview, url) {
        AudioPlayerActions(
            onPlayPause = { preview.toggle(url) },
            onSeek = preview::seek,
            onCycleSpeed = { preview.cycleRate() },
        )
    }
    AudioPlayerView(
        state = AudioPlayerState(
            isPlaying = transport.isPlaying,
            isLoading = transport.isLoading,
            liveFraction = transport.progress,
            liveElapsedSeconds = transport.currentSeconds,
            durationSeconds = if (transport.hasDuration) transport.durationSeconds else declaredSeconds,
            speed = PlaybackSpeed.fromRate(transport.playbackRate) ?: PlaybackSpeed.DEFAULT,
        ),
        context = MediaPlayerContext.MESSAGE_BUBBLE,
        accent = accentColor,
        actions = actions,
        modifier = modifier.fillMaxWidth(),
    )
}
