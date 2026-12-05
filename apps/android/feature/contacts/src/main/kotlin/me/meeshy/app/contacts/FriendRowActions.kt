package me.meeshy.app.contacts

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.semantics
import me.meeshy.feature.contacts.R
import me.meeshy.sdk.model.composer.ComposerLaunch
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshyControlSize
import me.meeshy.ui.theme.MeeshyIconSize
import me.meeshy.ui.theme.MeeshyPalette

/**
 * Les deux boutons glyphe, sans texte visible, au bout d'une ligne d'ami (#22022) : le message ouvre la conversation
 * directe pour écrire ; la caméra l'ouvre ET lance l'appareil photo d'un toucher, ou la feuille des pièces jointes d'un
 * appui long — geste aussi offert en action d'accessibilité « Joindre un fichier ». [onWrite] reçoit ce que le
 * composeur doit lancer (`null` = rien) ; l'hôte ouvre ou crée la conversation directe.
 */
@OptIn(ExperimentalFoundationApi::class)
@Composable
internal fun FriendRowActions(
    name: String,
    enabled: Boolean,
    onWrite: (ComposerLaunch?) -> Unit,
    modifier: Modifier = Modifier,
) {
    val attachLabel = stringResource(R.string.contacts_friends_attach_action)
    val attach = { onWrite(ComposerLaunch.Attachments) }
    Row(modifier = modifier, verticalAlignment = Alignment.CenterVertically) {
        IconButton(onClick = { onWrite(null) }, enabled = enabled) {
            Icon(
                imageVector = MeeshyIcons.Chat,
                contentDescription = stringResource(R.string.contacts_friends_write_a11y, name),
                tint = MeeshyPalette.Indigo500,
                modifier = Modifier.size(MeeshyIconSize.xl),
            )
        }
        Box(
            modifier = Modifier
                .size(MeeshyControlSize.minTouchTarget)
                .clip(CircleShape)
                .combinedClickable(
                    enabled = enabled,
                    role = Role.Button,
                    onLongClickLabel = attachLabel,
                    onLongClick = attach,
                    onClick = { onWrite(ComposerLaunch.Camera) },
                )
                .semantics {
                    if (enabled) customActions = listOf(CustomAccessibilityAction(attachLabel) { attach(); true })
                },
            contentAlignment = Alignment.Center,
        ) {
            Icon(
                imageVector = MeeshyIcons.Camera,
                contentDescription = stringResource(R.string.contacts_friends_photo_a11y, name),
                tint = MeeshyPalette.Indigo500,
                modifier = Modifier.size(MeeshyIconSize.xl),
            )
        }
    }
}
