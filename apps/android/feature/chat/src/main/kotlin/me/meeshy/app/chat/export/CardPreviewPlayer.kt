package me.meeshy.app.chat.export

import android.graphics.Bitmap
import android.net.Uri
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableDoubleStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import me.meeshy.sdk.media.ClipVideoFrames
import me.meeshy.sdk.model.imagine.CardClipOutput
import me.meeshy.sdk.model.imagine.CardClipWindow
import me.meeshy.ui.component.audio.AudioTrimPreviewPlayer
import me.meeshy.ui.component.audio.rememberAudioTrimPreviewPlayer

/**
 * **LE PASSAGE JOUÉ SUR L'APERÇU**, son compris (muet pour un GIF, qui n'en a pas) : la vidéo montre son image, le son avance sur son
 * lecteur. Une image en retard est sautée, jamais mise en file.
 */
@Stable
internal class CardPreviewPlayer(private val state: CardExportState, private val sound: AudioTrimPreviewPlayer, private val scope: CoroutineScope) {
    private var job by mutableStateOf<Job?>(null)
    val isPlaying: Boolean get() = job != null

    /** La tête, en secondes du fichier. */
    var playhead by mutableDoubleStateOf(0.0)
        private set

    fun toggle(moving: CardMoving) {
        if (isPlaying) stop() else play(moving)
    }

    fun stop() {
        job?.cancel()
        settle()
    }

    private fun settle() {
        job = null
        sound.stop()
        state.motion.frame = null
    }

    private fun play(moving: CardMoving) {
        val playable = moving.playable ?: return
        val window = moving.excerpt?.window ?: return
        val local = state.motion.files[playable.url] ?: return
        job = scope.launch {
            run(playable, local, window, silent = moving.output.clip == CardClipOutput.GIF)
            settle()
        }
    }

    private suspend fun run(playable: CardPlayable, local: CardLocalMedia, window: CardClipWindow, silent: Boolean) {
        val film = if (playable.isVideo) ClipVideoFrames(PREVIEW_SIDE) else null
        val shown = ArrayDeque<Bitmap>()
        try {
            if (!silent) {
                sound.load(Uri.fromFile(local.file).toString())
                sound.play(window.start, window.end)
            }
            val began = withFrameNanos { it }
            while (true) {
                val at = withFrameNanos { now -> if (silent) window.start + (now - began) / NANOS else sound.playhead.value }
                if (at >= window.end || (!silent && !sound.isPlaying.value)) return
                playhead = at
                film?.let { frames -> withContext(Dispatchers.Default) { frames.frameAt(local.file, (at * 1000).toLong()) } }?.let(shown::addLast)
                state.motion.frame = CardPreviewFrame(
                    CardMoment(maxOf(0.0, at - window.start)), shown.lastOrNull()?.let { mapOf(playable.id to it) }.orEmpty(),
                    playing = if (playable.isVideo) setOf(playable.id) else emptySet(),
                )
                while (shown.size > KEPT) shown.removeFirst().recycle()
            }
        } finally {
            withContext(NonCancellable + Dispatchers.Default) { film?.close() }
        }
    }

    private companion object {
        const val PREVIEW_SIDE = 480
        const val NANOS = 1e9

        /** L'image à l'écran et celles que le dessin tient peut-être encore. */
        const val KEPT = 3
    }
}

@Composable
internal fun rememberCardPreviewPlayer(state: CardExportState): CardPreviewPlayer {
    val sound = rememberAudioTrimPreviewPlayer()
    val scope = rememberCoroutineScope()
    val player = remember(state, sound, scope) { CardPreviewPlayer(state, sound, scope) }
    DisposableEffect(player) { onDispose { player.stop() } }
    return player
}
