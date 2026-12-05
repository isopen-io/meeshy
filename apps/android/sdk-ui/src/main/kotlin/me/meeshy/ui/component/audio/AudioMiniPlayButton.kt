package me.meeshy.ui.component.audio

import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Icon
import androidx.compose.runtime.Composable
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import me.meeshy.sdk.model.waveform.AudioProgressRing
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.motion.meeshyContentTransform
import me.meeshy.ui.motion.meeshyPopIn
import me.meeshy.ui.motion.meeshyPopOut
import me.meeshy.ui.motion.pressable

/**
 * **Le petit lecture/pause d'une surface qui n'est pas un lecteur** (pastille « dernier message non lu ») : un glyphe nu de
 * [diameter], cerclé de l'avancement ([AudioProgressRing]) dès que la lecture a commencé, sans disque ni pourcentage
 * touchable. L'appui s'enfonce, le glyphe s'échange en rebond. [label] est le nom lu par le lecteur d'écran.
 */
@Composable
public fun AudioMiniPlayButton(
    isPlaying: Boolean,
    progress: () -> Float,
    accent: Color,
    label: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    diameter: Dp = AudioMiniPlayButtonDiameter,
) {
    val reduceMotion = LocalReduceMotion.current
    val currentProgress = rememberUpdatedState(progress)
    val hasStarted by remember { derivedStateOf { currentProgress.value() > 0f } }
    AudioProgressRingFrame(
        fraction = { progress().toDouble() },
        discDiameter = diameter - (AudioProgressRing.OUTSET_DP * 2).dp,
        accent = accent,
        ink = accent,
        isLive = isPlaying,
        modifier = modifier,
        showsProgress = isPlaying || hasStarted,
        onFullscreen = null,
        isLabelAnnounced = false,
    ) {
        Box(
            modifier = Modifier
                .size(diameter)
                .pressable()
                .clip(CircleShape)
                .clickable(
                    interactionSource = remember { MutableInteractionSource() },
                    indication = null,
                    role = Role.Button,
                    onClick = onClick,
                )
                .semantics { contentDescription = label },
            contentAlignment = Alignment.Center,
        ) {
            AnimatedContent(
                targetState = isPlaying,
                transitionSpec = { meeshyContentTransform(reduceMotion, meeshyPopIn(reduceMotion) togetherWith meeshyPopOut(reduceMotion)) },
                contentAlignment = Alignment.Center,
                label = "audioMiniPlayButton",
            ) { playing ->
                Icon(imageVector = if (playing) MeeshyIcons.Pause else MeeshyIcons.Play, contentDescription = null, tint = accent)
            }
        }
    }
}

/** Le diamètre par défaut : 36 dp, un contrôle secondaire qui n'épaissit pas la pastille qui le loge. */
public val AudioMiniPlayButtonDiameter: Dp = 36.dp
