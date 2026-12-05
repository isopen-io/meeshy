package me.meeshy.app.conversations.links

import androidx.compose.foundation.layout.Box
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.res.stringResource
import me.meeshy.feature.conversations.R
import me.meeshy.ui.component.kit.MeeshyGlassButton
import me.meeshy.ui.component.kit.MeeshyGlassButtonKind
import me.meeshy.ui.component.kit.MeeshyGlassButtonSize
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshyTheme

/** Une action rangée derrière ⋯ ; [isDestructive] la peint dans la couleur de l'erreur. */
internal data class LinkMoreAction(
    val label: String,
    val icon: ImageVector,
    val isDestructive: Boolean = false,
    val perform: () -> Unit,
)

/**
 * Le ⋯ d'une rangée de lien : le rare (prolonger, supprimer) quitte le rang des actions fréquentes et reste à un geste.
 * Une entrée garde le nom accessible de l'ancien bouton ; [content] ajoute un contenu propre (un sous-menu d'échéances).
 */
@Composable
internal fun LinkMoreActions(
    actions: List<LinkMoreAction>,
    modifier: Modifier = Modifier,
    content: (@Composable (close: () -> Unit) -> Unit)? = null,
) {
    var expanded by remember { mutableStateOf(false) }
    Box(modifier) {
        MeeshyGlassButton(
            icon = MeeshyIcons.MoreHorizontal,
            label = stringResource(R.string.links_more_actions),
            onClick = { expanded = true },
            kind = MeeshyGlassButtonKind.Soft,
            size = MeeshyGlassButtonSize.S36,
        )
        DropdownMenu(expanded = expanded, onDismissRequest = { expanded = false }) {
            content?.invoke { expanded = false }
            actions.forEach { action ->
                val tint = if (action.isDestructive) MeeshyTheme.tokens.error else MeeshyTheme.tokens.textPrimary
                DropdownMenuItem(
                    text = { Text(action.label, color = tint) },
                    leadingIcon = { Icon(action.icon, contentDescription = null, tint = tint) },
                    onClick = {
                        expanded = false
                        action.perform()
                    },
                )
            }
        }
    }
}
