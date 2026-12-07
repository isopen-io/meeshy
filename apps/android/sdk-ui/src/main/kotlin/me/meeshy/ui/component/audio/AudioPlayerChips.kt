package me.meeshy.ui.component.audio

import me.meeshy.ui.motion.QuietAnimatedContent
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import me.meeshy.sdk.model.media.PlaybackSpeed
import me.meeshy.ui.R
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.accessibility.meeshyTapTarget
import me.meeshy.ui.haptics.rememberMeeshyHaptics
import me.meeshy.ui.motion.meeshyContentTransform
import me.meeshy.ui.motion.meeshyPopIn
import me.meeshy.ui.motion.meeshyPopOut
import me.meeshy.ui.motion.pressable
import me.meeshy.ui.theme.boundedScale

private const val CHIP_ACTIVE_ALPHA = 0.85f

/**
 * Colonne droite du lecteur : la puce vitesse (cyclique), seule. Le pourcentage et l'entrée du plein écran vivent sur
 * l'anneau du bouton lecture ([AudioPlayerButton]).
 */
@Composable
public fun AudioPlayerChipsColumn(
    speed: PlaybackSpeed,
    isCompact: Boolean,
    isDark: Boolean,
    accent: Color,
    onCycleSpeed: () -> Unit,
    modifier: Modifier = Modifier,
) {
    Column(modifier = modifier, horizontalAlignment = Alignment.End) {
        SpeedChip(speed, isCompact, isDark, accent, onCycleSpeed)
    }
}

@Composable
private fun SpeedChip(speed: PlaybackSpeed, isCompact: Boolean, isDark: Boolean, accent: Color, onCycle: () -> Unit) {
    val haptics = rememberMeeshyHaptics()
    val isDefault = speed == PlaybackSpeed.X1_0
    val label = stringResource(R.string.media_audio_speed_cycle, speed.label)
    val fill = if (isDefault) (if (isDark) Color.White.copy(alpha = 0.08f) else Color.Black.copy(alpha = 0.05f)) else accent.copy(alpha = CHIP_ACTIVE_ALPHA)
    val ink = if (isDefault) (if (isDark) Color.White.copy(alpha = 0.55f) else Color.Black.copy(alpha = 0.45f)) else Color.White
    val style = TextStyle(
        fontFamily = FontFamily.Monospace,
        fontWeight = FontWeight.Bold,
        fontSize = (if (isCompact) 9 else 10).sp.boundedScale(),
    )
    Box(
        modifier = Modifier
            .semantics { contentDescription = label; role = Role.Button }
            .pressable()
            .clickable {
                haptics.light()
                onCycle()
            }
            .meeshyTapTarget()
            .background(fill, CircleShape)
            .padding(horizontal = if (isCompact) 7.dp else 8.dp, vertical = if (isCompact) 2.dp else 3.dp),
        contentAlignment = Alignment.Center,
    ) {
        SpeedLabel(label = speed.label, widest = remember { PlaybackSpeed.widestLabel() }, ink = ink, style = style)
    }
}

/**
 * Le libellé d'une pastille de vitesse : il réserve la largeur de [widest] (la pastille ne change pas de taille d'un palier
 * à l'autre) et le palier s'échange par le rebond Meeshy.
 */
@Composable
internal fun SpeedLabel(label: String, widest: String, ink: Color, style: TextStyle, modifier: Modifier = Modifier) {
    val reduceMotion = LocalReduceMotion.current
    Box(modifier.clearAndSetSemantics { }, contentAlignment = Alignment.Center) {
        Text(text = widest, style = style, maxLines = 1, softWrap = false, modifier = Modifier.alpha(0f))
        QuietAnimatedContent(
            targetState = label,
            transitionSpec = { meeshyContentTransform(reduceMotion, meeshyPopIn(reduceMotion) togetherWith meeshyPopOut(reduceMotion)) },
            contentAlignment = Alignment.Center,
            label = "audioSpeedLabel",
        ) { shown ->
            Text(text = shown, color = ink, style = style, maxLines = 1, softWrap = false)
        }
    }
}
