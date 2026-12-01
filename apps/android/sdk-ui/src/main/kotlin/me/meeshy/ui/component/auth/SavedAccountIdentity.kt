package me.meeshy.ui.component.auth

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import me.meeshy.sdk.model.auth.SavedAccount
import me.meeshy.ui.component.MeeshyAvatar
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme

/**
 * Ce qu'une rangée de compte enregistré montre (iOS `SavedAccountRow`) : l'avatar, le nom, le pseudo, la puce
 * d'environnement d'un compte HORS production (#21245) et, s'il y a lieu, l'état de sa session (« Compte actuel »,
 * « Connecté »). La même rangée pour l'écran de connexion et pour « Changer de compte ».
 */
@Composable
fun SavedAccountIdentity(account: SavedAccount, statusLabel: String?, modifier: Modifier = Modifier) {
    Row(modifier = modifier, verticalAlignment = Alignment.CenterVertically) {
        MeeshyAvatar(name = account.shortName, size = 44.dp, imageUrl = account.avatarUrl)
        Column(modifier = Modifier.padding(start = MeeshySpacing.md)) {
            Text(
                text = account.shortName,
                style = MaterialTheme.typography.bodyMedium,
                fontWeight = FontWeight.SemiBold,
                color = MeeshyTheme.tokens.textPrimary,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            Row(horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.xs), verticalAlignment = Alignment.CenterVertically) {
                Text(
                    text = "@${account.username}",
                    style = MaterialTheme.typography.bodySmall,
                    color = MeeshyTheme.tokens.textMuted,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
                account.environmentLabel?.let { SavedAccountEnvironmentChip(label = it) }
            }
            statusLabel?.let {
                Text(
                    text = it,
                    style = MaterialTheme.typography.labelSmall,
                    color = MeeshyPalette.Indigo500,
                )
            }
        }
    }
}

/** Un compte hors production le dit : le reprendre change aussi de serveur. La production ne porte aucune puce. */
@Composable
fun SavedAccountEnvironmentChip(label: String, modifier: Modifier = Modifier) {
    Text(
        text = label,
        style = MaterialTheme.typography.labelSmall,
        fontWeight = FontWeight.SemiBold,
        color = MeeshyPalette.Warning,
        maxLines = 1,
        modifier = modifier
            .testTag("accounts.row.environment")
            .background(MeeshyPalette.Warning.copy(alpha = 0.15f), CircleShape)
            .padding(horizontal = MeeshySpacing.sm, vertical = 2.dp),
    )
}
