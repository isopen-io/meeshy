package me.meeshy.app.feed

import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import me.meeshy.feature.feed.R
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.component.kit.MeeshyGlassButton
import me.meeshy.ui.component.kit.MeeshyGlassButtonKind
import me.meeshy.ui.component.kit.MeeshyGlassButtonSize
import me.meeshy.ui.component.kit.MeeshyGlassGroup
import me.meeshy.ui.component.kit.MeeshyGlassTone
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.motion.meeshyContentTransform
import me.meeshy.ui.motion.meeshyPopIn
import me.meeshy.ui.motion.meeshyPopOut
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme

/**
 * **La trace du son de fond, en tête de la scène lue, et elle AGIT** (#5602, iOS `PostSceneSoundHeader`) : le crédit du son
 * (note et onde d'un son original, « titre · @auteur » d'un son emprunté), puis le coupe-son et l'arrêt/reprise de la scène
 * ENTIÈRE, deux petits disques de verre du kit. Posée au-dessus de la scène, jamais dessus : un son de fond ne produit aucun pixel au rendu.
 */
@Composable
internal fun PostSceneSoundHeader(
    credit: SceneSoundCredit,
    muted: Boolean,
    paused: Boolean,
    onToggleMute: () -> Unit,
    onTogglePlayback: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val tint = MeeshyTheme.tokens.textSecondary
    Row(modifier = modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End, verticalAlignment = Alignment.CenterVertically) {
        PostSceneSoundCredit(credit = credit, tint = tint, modifier = Modifier.weight(1f).padding(start = MeeshySpacing.sm))
        MeeshyGlassGroup(modifier = Modifier.padding(horizontal = MeeshySpacing.sm)) {
            Row(horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.md), verticalAlignment = Alignment.CenterVertically) {
                SceneHeaderToggle(
                    isOn = muted,
                    onIcon = MeeshyIcons.VolumeOff,
                    offIcon = MeeshyIcons.VolumeUp,
                    label = stringResource(if (muted) R.string.feed_scene_sound_unmute else R.string.feed_scene_sound_mute),
                    kind = if (muted) MeeshyGlassButtonKind.Active else MeeshyGlassButtonKind.Normal,
                    onClick = onToggleMute,
                )
                SceneHeaderToggle(
                    isOn = paused,
                    onIcon = MeeshyIcons.Play,
                    offIcon = MeeshyIcons.Pause,
                    label = stringResource(if (paused) R.string.feed_scene_resume else R.string.feed_scene_pause),
                    kind = MeeshyGlassButtonKind.Normal,
                    onClick = onTogglePlayback,
                )
            }
        }
    }
}

/** Un petit disque de verre du kit dont le glyphe bascule par le rebond Meeshy ; son nom dit ce que le toucher fera. */
@Composable
private fun SceneHeaderToggle(
    isOn: Boolean,
    onIcon: ImageVector,
    offIcon: ImageVector,
    label: String,
    kind: MeeshyGlassButtonKind,
    onClick: () -> Unit,
) {
    val reduceMotion = LocalReduceMotion.current
    MeeshyGlassButton(
        label = label,
        onClick = onClick,
        kind = kind,
        size = MeeshyGlassButtonSize.S36,
        tone = MeeshyGlassTone.Theme,
    ) { glyphSize ->
        AnimatedContent(
            targetState = isOn,
            transitionSpec = { meeshyContentTransform(reduceMotion, meeshyPopIn(reduceMotion) togetherWith meeshyPopOut(reduceMotion)) },
            contentAlignment = Alignment.Center,
            label = "sceneHeaderToggle",
        ) { on ->
            Icon(imageVector = if (on) onIcon else offIcon, contentDescription = null, modifier = Modifier.size(glyphSize))
        }
    }
}

/**
 * Le crédit du son joué, posé en tête de la barre (iOS `PostSceneSoundHeader`) : la note et l'onde d'un son original, la note et
 * « titre · @auteur » d'un son emprunté. L'œil et le lecteur d'écran reçoivent la même chose : « Son de fond · crédit · durée ».
 */
@Composable
private fun PostSceneSoundCredit(credit: SceneSoundCredit, tint: Color, modifier: Modifier) {
    val track = stringResource(R.string.feed_scene_sound_track)
    when (credit) {
        SceneSoundCredit.None -> Spacer(modifier)
        SceneSoundCredit.Original -> Row(
            modifier = modifier.semantics(mergeDescendants = true) { contentDescription = track },
            horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.xs),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Icon(imageVector = MeeshyIcons.MusicNote, contentDescription = null, tint = tint, modifier = Modifier.size(CREDIT_ICON_SIZE))
            Icon(imageVector = MeeshyIcons.Waveform, contentDescription = null, tint = tint, modifier = Modifier.size(CREDIT_ICON_SIZE))
        }
        is SceneSoundCredit.Library -> {
            val spoken = listOf(track, credit.attribution, credit.duration.orEmpty()).filter(String::isNotEmpty).joinToString(" · ")
            Row(
                modifier = modifier.semantics(mergeDescendants = true) { contentDescription = spoken },
                horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.xs),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Icon(imageVector = MeeshyIcons.MusicNote, contentDescription = null, tint = tint, modifier = Modifier.size(CREDIT_ICON_SIZE))
                Text(text = credit.line, color = tint, fontSize = 13.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
        }
    }
}

private val CREDIT_ICON_SIZE = 16.dp

