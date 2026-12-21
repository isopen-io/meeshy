package me.meeshy.ui.component.comments

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.Spring
import androidx.compose.animation.core.spring
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.scale
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Shadow
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.disabled
import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import me.meeshy.sdk.model.CommentReactionEntry
import me.meeshy.sdk.model.CommentReactionGlyph
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshyOpacity
import me.meeshy.ui.theme.MeeshySpacing

/** L'icône du kit qui dessine une réaction de commentaire (#24746) : un glyphe, jamais l'emoji. */
public fun CommentReactionGlyph.icon(): ImageVector = when (this) {
    CommentReactionGlyph.HEART -> MeeshyIcons.HeartFilled
    CommentReactionGlyph.LAUGH -> MeeshyIcons.LaughFilled
    CommentReactionGlyph.THUMB_UP -> MeeshyIcons.ThumbUpFilled
    CommentReactionGlyph.THUMB_DOWN -> MeeshyIcons.ThumbDownFilled
}

/** Le rebond d'une réaction qu'on pose : l'échelle visée, puis le retour à 1 ; aucun mouvement sous « Réduire les animations ». */
public object CommentReactionBounce {
    public const val PEAK: Float = 1.35f

    public fun peak(reduceMotion: Boolean): Float = if (reduceMotion) 1f else PEAK
}

/** Le ton d'une réaction : la mienne porte l'accent, une réaction que personne n'a posée reste discrète. */
public object CommentReactionLook {
    public fun alpha(entry: CommentReactionEntry): Float = if (entry.isMine || entry.count > 0) 1f else MeeshyOpacity.strong
}

internal fun reactionTag(glyph: CommentReactionGlyph): String = "comment-reaction-${glyph.name.lowercase()}"

/**
 * **Les quatre réactions d'un commentaire** (#24721, iOS `CommentReactionBar` #24713), dessinées en GLYPHES du kit
 * (#24746). La mienne porte l'accent [accent] dans une capsule ; une réaction que personne n'a posée reste discrète. Le
 * cœur garde le vocabulaire du « j'aime » ([likeLabel] / [unlikeLabel]), les trois autres se disent par leur emoji — ce
 * que lit TalkBack —, le compte étant leur valeur. Toucher joue un rebond bref du glyphe, absent quand les animations
 * sont réduites ; une réaction en vol est verrouillée. [onReact] reçoit l'EMOJI, la valeur qui voyage.
 */
@Composable
public fun CommentReactionBar(
    entries: List<CommentReactionEntry>,
    accent: Color,
    countColor: Color,
    likeLabel: String,
    unlikeLabel: String,
    onReact: (String) -> Unit,
    modifier: Modifier = Modifier,
    glyphSize: Dp = 15.dp,
    shadow: Shadow? = null,
) {
    Row(modifier, verticalAlignment = Alignment.CenterVertically) {
        entries.forEach { entry ->
            val label = when {
                entry.glyph != CommentReactionGlyph.HEART -> entry.emoji
                entry.isMine -> unlikeLabel
                else -> likeLabel
            }
            CommentReactionChip(entry, label, accent, countColor, glyphSize, shadow, onReact)
        }
    }
}

@Composable
private fun CommentReactionChip(
    entry: CommentReactionEntry,
    label: String,
    accent: Color,
    countColor: Color,
    glyphSize: Dp,
    shadow: Shadow?,
    onReact: (String) -> Unit,
) {
    val reduceMotion = LocalReduceMotion.current
    val scale = remember { Animatable(1f) }
    var taps by remember { mutableIntStateOf(0) }
    LaunchedEffect(taps) {
        if (taps == 0) return@LaunchedEffect
        val peak = CommentReactionBounce.peak(reduceMotion)
        if (peak == 1f) return@LaunchedEffect
        scale.animateTo(peak, spring(dampingRatio = Spring.DampingRatioNoBouncy, stiffness = Spring.StiffnessHigh))
        scale.animateTo(1f, spring(dampingRatio = Spring.DampingRatioMediumBouncy, stiffness = Spring.StiffnessMedium))
    }
    val react = {
        if (!entry.isInFlight) {
            taps += 1
            onReact(entry.emoji)
        }
    }
    val tint = if (entry.isMine) accent else countColor
    Row(
        modifier = Modifier
            .heightIn(min = 48.dp)
            .testTag(reactionTag(entry.glyph))
            .clearAndSetSemantics {
                contentDescription = label
                role = Role.Button
                selected = entry.isMine
                stateDescription = entry.count.toString()
                if (entry.isInFlight) disabled()
                onClick { react(); true }
            }
            .clickable(enabled = !entry.isInFlight, onClick = react)
            .padding(horizontal = MeeshySpacing.xxs),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Row(
            Modifier
                .alpha(CommentReactionLook.alpha(entry))
                .clip(CircleShape)
                .background(accent.copy(alpha = if (entry.isMine) MeeshyOpacity.light else 0f))
                .border(1.dp, accent.copy(alpha = if (entry.isMine) MeeshyOpacity.strong else 0f), CircleShape)
                .padding(horizontal = MeeshySpacing.xs, vertical = MeeshySpacing.xxs),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.xxs),
        ) {
            Icon(
                imageVector = entry.glyph.icon(),
                contentDescription = null,
                tint = tint,
                modifier = Modifier.size(glyphSize).scale(scale.value),
            )
            if (entry.count > 0) {
                Text(
                    text = entry.count.toString(),
                    style = TextStyle(color = tint, fontSize = 12.sp, fontWeight = FontWeight.SemiBold, shadow = shadow),
                )
            }
        }
    }
}
