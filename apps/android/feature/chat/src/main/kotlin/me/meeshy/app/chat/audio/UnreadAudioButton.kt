package me.meeshy.app.chat.audio

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.stringResource
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.coroutines.flow.Flow
import me.meeshy.app.chat.LocalChatVoicePlayback
import me.meeshy.feature.chat.R
import me.meeshy.ui.component.audio.AudioMiniPlayButton
import me.meeshy.ui.component.bubble.BubbleAudioPlayback

/**
 * Le ▶ / ⏸ de la pastille « dernier message non lu » quand ce message est un vocal (iOS `ConversationScrollControlsView`,
 * `onPlayAudio`) : un geste, sans quitter le bas du fil. Il bascule la lecture si ce vocal est le courant, sinon il démarre
 * la file depuis lui. Sans lecteur de fil (aperçus, tests de rendu), il ne s'affiche pas.
 */
@Composable
internal fun UnreadAudioButton(attachmentId: String, accentColor: Color, modifier: Modifier = Modifier) {
    val voice = LocalChatVoicePlayback.current ?: return
    val ids = remember(attachmentId) { listOf(attachmentId) }
    val flow: Flow<BubbleAudioPlayback?> = remember(voice, ids) { voice.playbackFor(ids) }
    val initial = remember(voice, ids) { voice.currentPlayback(ids) }
    val playback by flow.collectAsStateWithLifecycle(initialValue = initial)
    val isPlaying = playback?.isPlaying == true
    AudioMiniPlayButton(
        isPlaying = isPlaying,
        progress = { playback?.progress ?: 0f },
        accent = accentColor,
        label = stringResource(if (isPlaying) R.string.chat_media_pause else R.string.chat_media_play),
        onClick = { voice.tapAttachment(attachmentId) },
        modifier = modifier,
    )
}
