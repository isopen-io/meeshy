package me.meeshy.app.settings

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.snap
import androidx.compose.animation.core.spring
import androidx.compose.animation.expandVertically
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.shrinkVertically
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import me.meeshy.feature.settings.R
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.haptics.rememberMeeshyHaptics
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshyRadius
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme

private val FoldMinHeight = 44.dp

/**
 * Le pli « Annexes » (iOS `SettingsAnnexFold`, #18589) : ce qu'on ouvre une fois par an se range sous UNE rangée,
 * dépliée d'un toucher. Replié, il dit ce qu'il contient ([summary]) pour que la recherche visuelle reste possible.
 */
@Composable
internal fun SettingsAnnexFold(
    unfolded: Boolean,
    summary: String,
    onToggle: () -> Unit,
    content: @Composable ColumnScope.() -> Unit,
) {
    Column(verticalArrangement = Arrangement.spacedBy(MeeshySpacing.xl)) {
        SettingsAnnexToggle(unfolded = unfolded, summary = summary, onToggle = onToggle)
        val reduceMotion = LocalReduceMotion.current
        AnimatedVisibility(
            visible = unfolded,
            enter = if (reduceMotion) fadeIn(snap()) else fadeIn() + expandVertically(spring()),
            exit = if (reduceMotion) fadeOut(snap()) else fadeOut() + shrinkVertically(spring()),
        ) {
            Column(verticalArrangement = Arrangement.spacedBy(MeeshySpacing.xl), content = content)
        }
    }
}

@Composable
private fun SettingsAnnexToggle(unfolded: Boolean, summary: String, onToggle: () -> Unit) {
    val haptics = rememberMeeshyHaptics()
    val title = stringResource(R.string.settings_annex_title)
    val state = stringResource(if (unfolded) R.string.settings_annex_unfolded else R.string.settings_annex_folded)
    val rotation by animateFloatAsState(if (unfolded) 180f else 0f, label = "annexChevron")
    val shape = RoundedCornerShape(MeeshyRadius.lg)
    val toggle = {
        haptics.light()
        onToggle()
    }
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .heightIn(min = FoldMinHeight)
            .clip(shape)
            .background(MeeshyTheme.tokens.inputBackground)
            .border(1.dp, MeeshyTheme.tokens.textMuted.copy(alpha = 0.12f), shape)
            .clickable(role = Role.Button, onClick = toggle)
            .semantics(mergeDescendants = true) { stateDescription = state }
            .padding(horizontal = MeeshySpacing.md, vertical = MeeshySpacing.sm),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(
                text = title,
                style = MaterialTheme.typography.bodyMedium,
                fontWeight = FontWeight.SemiBold,
                color = MeeshyTheme.tokens.textPrimary,
            )
            Text(
                text = summary,
                style = MaterialTheme.typography.bodySmall,
                color = MeeshyTheme.tokens.textSecondary,
            )
        }
        Spacer(Modifier.width(MeeshySpacing.md))
        Icon(
            imageVector = MeeshyIcons.ChevronDown,
            contentDescription = null,
            tint = MeeshyTheme.tokens.textMuted,
            modifier = Modifier.rotate(rotation),
        )
    }
}
