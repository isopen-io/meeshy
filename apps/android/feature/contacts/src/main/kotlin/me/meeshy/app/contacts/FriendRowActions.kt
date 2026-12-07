package me.meeshy.app.contacts

import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.size
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import me.meeshy.feature.contacts.R
import me.meeshy.sdk.model.composer.ComposerLaunch
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshyIconSize
import me.meeshy.ui.theme.MeeshyPalette

/**
 * Les deux boutons glyphe, sans texte visible, au bout d'une ligne d'ami (#22022, vue Amis v3 Q1) : le message ouvre la
 * conversation directe pour écrire ; la photo l'ouvre sur la GRANDE feuille des pièces jointes du composeur — photo,
 * vidéo, fichier, appareil photo : le choix se fait dans la feuille, plus aucune caméra ne s'ouvre d'elle-même.
 * [onWrite] reçoit ce que le composeur doit lancer (`null` = rien) ; l'hôte ouvre ou crée la conversation directe.
 */
@Composable
internal fun FriendRowActions(
    name: String,
    enabled: Boolean,
    onWrite: (ComposerLaunch?) -> Unit,
    modifier: Modifier = Modifier,
) {
    Row(modifier = modifier, verticalAlignment = Alignment.CenterVertically) {
        IconButton(onClick = { onWrite(null) }, enabled = enabled) {
            Icon(
                imageVector = MeeshyIcons.Chat,
                contentDescription = stringResource(R.string.contacts_friends_write_a11y, name),
                tint = MeeshyPalette.Indigo500,
                modifier = Modifier.size(MeeshyIconSize.xl),
            )
        }
        IconButton(onClick = { onWrite(ComposerLaunch.Attachments) }, enabled = enabled) {
            Icon(
                imageVector = MeeshyIcons.Camera,
                contentDescription = stringResource(R.string.contacts_friends_photo_a11y, name),
                tint = MeeshyPalette.Indigo500,
                modifier = Modifier.size(MeeshyIconSize.xl),
            )
        }
    }
}
