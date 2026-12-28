package me.meeshy.app.chat

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material3.Icon
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import me.meeshy.feature.chat.R
import me.meeshy.sdk.model.composer.RecentMediaInlinePlayback
import me.meeshy.ui.component.kit.MeeshyGlass
import me.meeshy.ui.component.video.ReelPlayerHandle
import me.meeshy.ui.component.video.ReelVideoSurface
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme

/** Le lecteur en ligne de la Galerie : une seule vidéo à la fois, et seulement à une image par rangée. */
@Stable
internal class RecentMediaInlinePlayer {
    var playback by mutableStateOf(RecentMediaInlinePlayback())
    var handle: ReelPlayerHandle? by mutableStateOf(null)

    fun skip(byMs: Long) {
        val live = handle ?: return
        live.seekTo(RecentMediaInlinePlayback.seek(live.positionMs(), byMs, live.durationMs()))
    }
}

@Composable
internal fun rememberRecentMediaInlinePlayer(columns: Int): RecentMediaInlinePlayer {
    val player = remember { RecentMediaInlinePlayer() }
    LaunchedEffect(columns) { player.playback = player.playback.atColumns(columns) }
    return player
}

/** La surface quand elle joue, puis reculer · lecture ou pause · avancer (iOS `RecentMediaInlineVideo`). Lue sur l'appareil, sans copie en cache. */
@Composable
internal fun BoxScope.RecentMediaInlineVideo(item: RecentMediaItem, player: RecentMediaInlinePlayer) {
    val isCurrent = player.playback.current == item.id
    val isPlaying = player.playback.isPlaying(item.id)
    DisposableEffect(item.id) {
        onDispose { player.playback = player.playback.left(item.id) }
    }
    if (isCurrent) {
        ReelVideoSurface(
            mediaUrl = item.uri.toString(),
            isActive = true,
            rewindWhenInactive = false,
            modifier = Modifier.fillMaxSize(),
            muted = false,
            paused = !isPlaying,
            onPlayer = { player.handle = it },
            onAudioFocusLost = { if (player.playback.isPlaying(item.id)) player.playback = player.playback.toggled(item.id) },
            cached = false,
        )
    }
    MeeshyGlass(Modifier.align(Alignment.BottomCenter).padding(bottom = MeeshySpacing.sm)) {
        Row {
            if (isCurrent) {
                InlineControl(MeeshyIcons.Replay10, stringResource(R.string.composer_gallery_video_back)) {
                    player.skip(-RecentMediaInlinePlayback.SKIP_MS)
                }
            }
            InlineControl(
                icon = if (isPlaying) MeeshyIcons.Pause else MeeshyIcons.Play,
                label = stringResource(if (isPlaying) R.string.composer_gallery_video_pause else R.string.composer_gallery_video_play),
            ) { player.playback = player.playback.toggled(item.id) }
            if (isCurrent) {
                InlineControl(MeeshyIcons.Forward10, stringResource(R.string.composer_gallery_video_forward)) {
                    player.skip(RecentMediaInlinePlayback.SKIP_MS)
                }
            }
        }
    }
}

@Composable
private fun InlineControl(icon: ImageVector, label: String, onClick: () -> Unit) {
    Box(Modifier.size(48.dp).clickable(role = Role.Button, onClick = onClick), contentAlignment = Alignment.Center) {
        Icon(icon, contentDescription = label, tint = MeeshyTheme.tokens.textPrimary)
    }
}
