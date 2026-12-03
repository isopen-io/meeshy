package me.meeshy.app.contacts

import androidx.compose.material3.AlertDialog
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import me.meeshy.feature.contacts.R
import me.meeshy.sdk.model.FriendRequestUser
import me.meeshy.sdk.model.friend.ContactName
import me.meeshy.sdk.model.friend.profileName
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshyTheme

/**
 * « Renommer » une personne (#21419), la même règle au carnet et sur sa fiche : le champ porte le
 * nom personnel déjà donné, vide s'il n'y en a pas, et le nom de profil s'y lit en filigrane.
 * Valider un texte le change, valider le champ vide le retire : le nom de profil revient. Ce que
 * le geste devient ([ContactName.normalized], [ContactName.changes]) est décidé par le modèle.
 */
@Composable
fun ContactNameDialog(
    personId: String,
    contactName: String?,
    profileName: String,
    onSave: (String) -> Unit,
    onDismiss: () -> Unit,
) {
    var text by rememberSaveable(personId) { mutableStateOf(ContactName.normalized(contactName).orEmpty()) }
    val fieldName = stringResource(R.string.contacts_rename_field)
    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = MeeshyTheme.tokens.backgroundSecondary,
        title = { Text(stringResource(R.string.contacts_rename_title), color = MeeshyTheme.tokens.textPrimary) },
        text = {
            OutlinedTextField(
                value = text,
                onValueChange = { text = it.take(ContactName.MAX_LENGTH) },
                singleLine = true,
                placeholder = { Text(profileName) },
                modifier = Modifier
                    .semantics { contentDescription = fieldName }
                    .testTag(CONTACT_NAME_FIELD_TAG),
            )
        },
        confirmButton = {
            TextButton(onClick = { onSave(text) }) {
                Text(stringResource(R.string.contacts_rename_save), color = MeeshyPalette.Indigo500)
            }
        },
        dismissButton = {
            TextButton(onClick = onDismiss) {
                Text(stringResource(R.string.contacts_rename_cancel), color = MeeshyTheme.tokens.textSecondary)
            }
        },
    )
}

@Composable
internal fun ContactNameDialog(
    friend: FriendRequestUser,
    onSave: (String) -> Unit,
    onDismiss: () -> Unit,
) {
    ContactNameDialog(
        personId = friend.id,
        contactName = friend.contactName,
        profileName = friend.profileName.ifBlank { friend.username },
        onSave = onSave,
        onDismiss = onDismiss,
    )
}

const val CONTACT_NAME_FIELD_TAG: String = "contact-name-field"
