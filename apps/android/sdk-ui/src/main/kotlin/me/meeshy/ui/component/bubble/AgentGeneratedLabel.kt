package me.meeshy.ui.component.bubble

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import me.meeshy.sdk.model.agent.AgentGeneratedMark
import me.meeshy.ui.R
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme

/** Ce message porte « Généré par IA » ([AgentGeneratedMark]). */
public val BubbleContent.isAgentGenerated: Boolean get() = AgentGeneratedMark.applies(sourceKind, isDeleted)

/**
 * « Généré par IA » : étincelles et libellé en caption `textMuted`, sur UNE ligne, au-dessus du texte (iOS
 * `AgentGeneratedLabel`, #24282). La bulle, la rangée plate et la Rivière montent celle-ci.
 */
@Composable
public fun AgentGeneratedLabel(modifier: Modifier = Modifier) {
    val muted = MeeshyTheme.tokens.textMuted
    Row(
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.xs),
        modifier = modifier
            .padding(horizontal = MeeshySpacing.xs)
            .padding(bottom = MeeshySpacing.xxs)
            .semantics(mergeDescendants = true) {},
    ) {
        Icon(
            imageVector = MeeshyIcons.Sparkles,
            contentDescription = null,
            tint = muted,
            modifier = Modifier.size(12.dp),
        )
        Text(
            text = stringResource(R.string.agent_message_generated),
            style = MaterialTheme.typography.labelSmall,
            color = muted,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
    }
}
