package me.meeshy.app.feed

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import me.meeshy.sdk.model.media.MediaPlayerContext
import me.meeshy.ui.component.audio.AudioPlayerActions
import me.meeshy.ui.component.audio.AudioPlayerState
import me.meeshy.ui.component.audio.AudioPlayerView
import me.meeshy.ui.theme.MeeshyPalette

/**
 * Le son d'un commentaire, dans le lecteur des messages (#21856, iOS `AudioPlayerView(.feedPost)`) : anneau et pourcentage
 * sous l'anneau, onde, vitesse ; le moteur est celui des posts du fil.
 */
@Composable
internal fun CommentAudioPlayer(
    item: CommentMediaPreview,
    modifier: Modifier = Modifier,
    viewModel: FeedAudioPlaybackViewModel = hiltViewModel(),
) {
    val url = item.url ?: return
    val engine by viewModel.playback.collectAsStateWithLifecycle()
    CommentAudioPlayerContent(
        state = CommentAudioPlayback.playerState(item, engine),
        accent = MeeshyPalette.Indigo500,
        actions = AudioPlayerActions(
            onPlayPause = { viewModel.toggle(item.id, url) },
            onSeek = { fraction -> viewModel.seek(item.id, fraction) },
            onCycleSpeed = viewModel::cycleSpeed,
        ),
        modifier = modifier,
    )
}

/** La projection sans état : testable sans moteur ni Hilt. */
@Composable
internal fun CommentAudioPlayerContent(
    state: AudioPlayerState,
    accent: Color,
    actions: AudioPlayerActions,
    modifier: Modifier = Modifier,
) {
    AudioPlayerView(state = state, context = MediaPlayerContext.FEED_POST, accent = accent, actions = actions, modifier = modifier)
}
