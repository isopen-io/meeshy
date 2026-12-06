package me.meeshy.app.reels

import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.semantics
import me.meeshy.ui.R as UiR

/**
 * L'action TalkBack du média d'un réel (iOS `accessibilityAction(playPause)`) : le même effet que le toucher,
 * nommée par ce qu'elle fera. Absente quand rien ne se lit — un contrôle sans effet n'existe pas.
 */
@Composable
internal fun Modifier.reelPlaybackAction(isPlaying: Boolean, enabled: Boolean, onToggle: () -> Unit): Modifier {
    if (!enabled) return this
    val label = stringResource(if (isPlaying) UiR.string.fullscreen_pause else UiR.string.fullscreen_play)
    return semantics {
        customActions = listOf(CustomAccessibilityAction(label) { onToggle(); true })
    }
}
