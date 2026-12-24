package me.meeshy.app.chat

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.net.Uri
import android.provider.ContactsContract.CommonDataKinds.Phone
import android.provider.ContactsContract.Contacts
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat
import androidx.lifecycle.compose.LifecycleResumeEffect
import java.text.Collator
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import me.meeshy.feature.chat.R
import me.meeshy.ui.component.MeeshyAvatar
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme
import me.meeshy.ui.R as UiR

/** Une fiche du carnet telle que la liste la montre ; [uri] la relit en entier au moment de la joindre. */
internal data class AddressBookRow(val uri: Uri, val name: String, val detail: String?, val photo: String? = null)

/**
 * L'onglet Contact du panneau d'ajout (#24440, iOS `ComposerContactsPage`) : les fiches du carnet, et un toucher joint la
 * carte, panneau ouvert. L'accès ne se demande qu'au toucher du bouton qui le dit ; sans lui, le sélecteur du système, qui
 * n'en exige aucun, reste à un geste. Le carnet n'est lu qu'une fois l'onglet montré ([current]).
 */
@Composable
internal fun ComposerContactsPage(current: Boolean, accent: Color, onPick: (Uri) -> Unit, onSystemPicker: () -> Unit) {
    val context = LocalContext.current
    var granted by remember { mutableStateOf(context.readsAddressBook()) }
    var refused by rememberSaveable { mutableStateOf(false) }
    var rows by remember { mutableStateOf<List<AddressBookRow>?>(null) }
    val permission = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { allowed ->
        granted = allowed
        refused = !allowed
    }
    LifecycleResumeEffect(Unit) {
        granted = context.readsAddressBook()
        onPauseOrDispose { }
    }
    LaunchedEffect(current, granted) {
        if (current && granted && rows == null) {
            rows = withContext(Dispatchers.IO) { runCatching { AddressBookRows.read(context) }.getOrDefault(emptyList()) }
        }
    }
    val shown = rows
    when {
        !granted -> ContactsNotice(
            text = stringResource(if (refused) R.string.composer_contacts_refused else R.string.composer_contacts_ask),
            accent = accent,
            onAllow = { permission.launch(Manifest.permission.READ_CONTACTS) }.takeUnless { refused },
            onSystemPicker = onSystemPicker,
        )
        shown == null -> Unit
        shown.isEmpty() -> ContactsNotice(stringResource(R.string.composer_contacts_empty), accent, onAllow = null, onSystemPicker)
        else -> LazyColumn(Modifier.fillMaxSize()) {
            items(shown, key = { it.uri.toString() }) { row -> ContactRow(row) { onPick(row.uri) } }
        }
    }
}

@Composable
private fun ContactRow(row: AddressBookRow, onClick: () -> Unit) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .heightIn(min = 56.dp)
            .clickable(role = Role.Button, onClick = onClick)
            .padding(horizontal = MeeshySpacing.lg, vertical = MeeshySpacing.xs),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.md),
    ) {
        MeeshyAvatar(name = row.name, localPhotoUri = row.photo, size = 40.dp)
        Column(Modifier.weight(1f)) {
            Text(row.name, color = MeeshyTheme.tokens.textPrimary, style = MaterialTheme.typography.bodyLarge, maxLines = 1, overflow = TextOverflow.Ellipsis)
            row.detail?.let {
                Text(it, color = MeeshyTheme.tokens.textSecondary, style = MaterialTheme.typography.bodySmall, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
        }
    }
}

@Composable
private fun ContactsNotice(text: String, accent: Color, onAllow: (() -> Unit)?, onSystemPicker: () -> Unit) {
    Column(
        modifier = Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = MeeshySpacing.lg, vertical = MeeshySpacing.md),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(MeeshySpacing.sm, Alignment.CenterVertically),
    ) {
        Text(text, color = MeeshyTheme.tokens.textSecondary, style = MaterialTheme.typography.bodyMedium, textAlign = TextAlign.Center)
        val colors = ButtonDefaults.buttonColors(containerColor = accent)
        if (onAllow == null) {
            Button(onClick = onSystemPicker, colors = colors) { Text(stringResource(UiR.string.composer_drawer_door_contact)) }
        } else {
            Button(onClick = onAllow, colors = colors) { Text(stringResource(R.string.composer_contacts_allow)) }
            TextButton(onClick = onSystemPicker) { Text(stringResource(UiR.string.composer_drawer_door_contact), color = accent) }
        }
    }
}

private fun Context.readsAddressBook(): Boolean =
    ContextCompat.checkSelfPermission(this, Manifest.permission.READ_CONTACTS) == PackageManager.PERMISSION_GRANTED

/** Deux requêtes en masse, jamais une par fiche. Une fiche sans nom ne se reconnaît pas dans une liste : elle n'y est pas. */
internal object AddressBookRows {
    fun read(context: Context): List<AddressBookRow> {
        val phones = HashMap<Long, String>()
        val resolver = context.contentResolver
        resolver.query(Phone.CONTENT_URI, arrayOf(Phone.CONTACT_ID, Phone.NUMBER), null, null, null)?.use { cursor ->
            while (cursor.moveToNext()) cursor.getString(1)?.let { phones.putIfAbsent(cursor.getLong(0), it) }
        }
        val rows = mutableListOf<AddressBookRow>()
        val columns = arrayOf(Contacts._ID, Contacts.LOOKUP_KEY, Contacts.DISPLAY_NAME_PRIMARY, Contacts.PHOTO_THUMBNAIL_URI)
        resolver.query(Contacts.CONTENT_URI, columns, null, null, null)?.use { cursor ->
            while (cursor.moveToNext()) {
                val name = cursor.getString(2)?.trim().orEmpty()
                val id = cursor.getLong(0)
                if (name.isNotEmpty()) rows += AddressBookRow(Contacts.getLookupUri(id, cursor.getString(1)), name, phones[id], cursor.getString(3))
            }
        }
        val order = Collator.getInstance()
        return rows.sortedWith { a, b -> order.compare(a.name, b.name) }
    }
}
