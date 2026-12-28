package me.meeshy.ui.component.audio

import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.SkipNext
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import me.meeshy.sdk.model.QueuedAudio
import me.meeshy.sdk.model.fullscreen.AudioFullscreenAutoplay
import me.meeshy.ui.R
import me.meeshy.ui.component.chrome.MeeshyGlassSurface
import me.meeshy.ui.component.fullscreen.FullscreenChromeDimens
import me.meeshy.ui.motion.pressable
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme

/**
 * **« Lecture automatique »** (#26782, iOS `AudioFullscreenAutoplayToggle`) : au bout de la barre haute, la pastille entière
 * bascule. Le nom s'écrit quand il tient dans la place laissée par [reserved] (le bouton qui suit) ; sinon le glyphe « piste
 * suivante » le remplace, et TalkBack lit toujours le nom.
 */
@Composable
internal fun AudioFullscreenAutoplayToggle(
    player: AudioFullscreenPlayer,
    accent: Color,
    reserved: Dp,
    onInteraction: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val isOn by player.autoplay.collectAsState()
    val title = stringResource(R.string.audio_fullscreen_autoplay)
    val style = MaterialTheme.typography.labelLarge.copy(fontWeight = FontWeight.SemiBold)
    val ink = MeeshyTheme.tokens.textPrimary
    val measurer = rememberTextMeasurer()
    val density = LocalDensity.current
    val nameWidth = remember(title, style, density) { with(density) { measurer.measure(title, style).size.width.toDp() } }
    BoxWithConstraints(modifier) {
        val named = AudioFullscreenAutoplay.namesItself((maxWidth - reserved).value, nameWidth.value, FACE_WIDTH.value)
        MeeshyGlassSurface(
            shape = CircleShape,
            modifier = Modifier
                .pressable()
                .toggleable(
                    value = isOn,
                    interactionSource = remember { MutableInteractionSource() },
                    indication = null,
                    role = Role.Switch,
                    onValueChange = { on ->
                        onInteraction()
                        player.setAutoplay(on)
                    },
                )
                .semantics { contentDescription = title },
        ) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                modifier = Modifier
                    .heightIn(min = FullscreenChromeDimens.tapTarget)
                    .padding(start = FACE_START, end = FACE_END)
                    .clearAndSetSemantics { },
            ) {
                if (named) {
                    Text(text = title, style = style, color = ink, maxLines = 1)
                } else {
                    Icon(Icons.Filled.SkipNext, contentDescription = null, tint = ink, modifier = Modifier.size(FullscreenChromeDimens.discGlyph))
                }
                Spacer(Modifier.width(FACE_GAP))
                Switch(checked = isOn, onCheckedChange = null, colors = SwitchDefaults.colors(checkedTrackColor = accent))
            }
        }
    }
}

/**
 * Le plein écran tient la fin de piste tant qu'il est ouvert ([AudioFullscreenPlayer.decideTrackEnd]). En se fermant il la rend au
 * fil, avec la file de la conversation après le vocal qui joue ([conversationTail]) ; la lecture, elle, ne s'arrête pas.
 */
@Composable
internal fun AudioFullscreenQueueHold(player: AudioFullscreenPlayer, ids: List<String>, conversationTail: (String) -> List<QueuedAudio>) {
    val latestIds by rememberUpdatedState(ids)
    val latestTail by rememberUpdatedState(conversationTail)
    DisposableEffect(player) {
        player.decideTrackEnd(held = true)
        onDispose {
            player.decideTrackEnd(held = false)
            val active = player.activeAttachmentId.value
            if (active != null && active in latestIds) player.replaceUpcoming(latestTail(active))
        }
    }
}

private val FACE_START = MeeshySpacing.md
private val FACE_GAP = MeeshySpacing.sm
private val FACE_END = MeeshySpacing.xs
private val SWITCH_WIDTH = 52.dp

/** Tout ce que la pastille porte à côté du nom. */
private val FACE_WIDTH = FACE_START + FACE_GAP + SWITCH_WIDTH + FACE_END
