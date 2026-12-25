package me.meeshy.app.chat

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.AddCircle
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import me.meeshy.feature.chat.R
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshyRadius
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme

/**
 * Ce qui coiffe la grille pendant une sélection : la quitter, la garder dans le Kernel, l'ajouter. [onKeepInKernel] `null` :
 * le Kernel n'est pas là, le verbe n'existe pas (#24617, G5).
 */
@Composable
internal fun RecentMediaSelectionBar(
    count: Int,
    isBatchResolving: Boolean,
    accentColor: Color,
    onCancel: () -> Unit,
    onConfirm: () -> Unit,
    onKeepInKernel: (() -> Unit)? = null,
) {
    val cancelLabel = stringResource(R.string.composer_a11y_cancelSelection)
    val addLabel = stringResource(R.string.composer_a11y_addSelection)
    val canConfirm = count > 0 && !isBatchResolving
    Row(
        modifier = Modifier.fillMaxWidth().padding(horizontal = GRID_HORIZONTAL_PADDING, vertical = MeeshySpacing.xs),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(
            text = stringResource(R.string.composer_recent_cancelSelection),
            style = MaterialTheme.typography.labelLarge,
            fontWeight = FontWeight.SemiBold,
            color = MeeshyTheme.tokens.textSecondary,
            modifier = Modifier
                .clip(RoundedCornerShape(MeeshyRadius.pill))
                .clickable(role = Role.Button, onClickLabel = cancelLabel, onClick = onCancel)
                .heightIn(min = 48.dp)
                .padding(horizontal = MeeshySpacing.md, vertical = MeeshySpacing.smPlus),
        )
        Box(Modifier.weight(1f))
        if (onKeepInKernel != null) KeepSelectionButton(enabled = canConfirm, onClick = onKeepInKernel)
        Row(
            modifier = Modifier
                .clip(RoundedCornerShape(MeeshyRadius.pill))
                .background(accentColor.copy(alpha = if (canConfirm) 1f else 0.5f))
                .clickable(enabled = canConfirm, role = Role.Button, onClickLabel = addLabel, onClick = onConfirm)
                .heightIn(min = 48.dp)
                .padding(horizontal = MeeshySpacing.mdPlus),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.xsPlus),
        ) {
            if (isBatchResolving) {
                CircularProgressIndicator(color = Color.White, strokeWidth = 2.dp, modifier = Modifier.size(16.dp))
            } else {
                Icon(Icons.Filled.AddCircle, contentDescription = null, tint = Color.White, modifier = Modifier.size(16.dp))
            }
            Text(
                text = stringResource(R.string.composer_recent_addSelected, count),
                style = MaterialTheme.typography.labelLarge,
                fontWeight = FontWeight.Bold,
                color = Color.White,
            )
        }
    }
}

/** « Kernel » (iOS `composer.recent.keepSelection`) : le mot court, que TalkBack dit en entier. */
@Composable
private fun KeepSelectionButton(enabled: Boolean, onClick: () -> Unit) {
    val spoken = stringResource(R.string.composer_a11y_keepSelection)
    val tint = MeeshyTheme.tokens.textPrimary.copy(alpha = if (enabled) 1f else 0.5f)
    Row(
        modifier = Modifier
            .clip(RoundedCornerShape(MeeshyRadius.pill))
            .clickable(enabled = enabled, role = Role.Button, onClick = onClick)
            .semantics { contentDescription = spoken }
            .heightIn(min = 48.dp)
            .padding(horizontal = MeeshySpacing.md),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.xs),
    ) {
        Icon(MeeshyIcons.Lock, contentDescription = null, tint = tint, modifier = Modifier.size(16.dp))
        Text(
            text = stringResource(R.string.composer_recent_keepSelection),
            style = MaterialTheme.typography.labelLarge,
            fontWeight = FontWeight.SemiBold,
            color = tint,
        )
    }
}
