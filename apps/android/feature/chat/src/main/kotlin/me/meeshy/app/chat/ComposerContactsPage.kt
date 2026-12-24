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
import me.meeshy.sdk.model.FriendRequestUser
import me.meeshy.sdk.model.avatar.AvatarContext
import me.meeshy.sdk.model.composer.ComposerPanelQuery
import me.meeshy.sdk.model.composer.ComposerPanelSearchOutcome
import me.meeshy.sdk.model.friend.avatarRing
import me.meeshy.sdk.model.friend.servedPresence
import me.meeshy.ui.component.MeeshyAvatar
import me.meeshy.ui.component.permission.openAppSettings
import me.meeshy.ui.component.rememberPresence
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme
import me.meeshy.ui.R as UiR

/** Une fiche du carnet telle que la liste la montre ; [uri] la relit en entier au moment de la joindre. */
internal data class AddressBookRow(val uri: Uri, val name: String, val detail: String?, val photo: String? = null) {
    /** Ce que la fiche offre à la recherche, replié une fois, à la lecture du carnet. */
    val folded: String = ComposerPanelQuery.haystack(name, detail)
}

/**
 * L'onglet Contact du panneau d'ajout (#24440, #26246, iOS `ComposerContactsPage`) : mes amis, un de mes cercles, ou les fiches
 * du carnet, selon la puce et la recherche ; un toucher joint la carte, panneau ouvert. L'accès au carnet ne se demande qu'au
 * toucher du bouton qui le dit, jamais en cherchant ; sans lui, le sélecteur du système, qui n'en exige aucun, reste à un
 * geste. Rien n'est lu avant que l'onglet soit montré ([current]).
 */
@Composable
internal fun ComposerContactsPage(
    current: Boolean,
    accent: Color,
    state: ComposerContactsState,
    onPick: (Uri) -> Unit,
    onPickFriend: (FriendRequestUser) -> Unit,
    onSystemPicker: () -> Unit,
) {
    val context = LocalContext.current
    var refused by rememberSaveable { mutableStateOf(false) }
    val permission = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { allowed ->
        state.phonebookGranted = allowed
        refused = !allowed
    }
    LifecycleResumeEffect(state) {
        state.phonebookGranted = context.readsAddressBook()
        onPauseOrDispose { }
    }
    LaunchedEffect(current, state) { if (current) state.loadFriends() }
    val readsPhonebook = current && state.phonebookGranted && state.wantsPhonebook && state.phonebook == null
    LaunchedEffect(readsPhonebook) {
        if (readsPhonebook) state.phonebook = withContext(Dispatchers.IO) { runCatching { AddressBookRows.read(context) }.getOrDefault(emptyList()) }
    }
    val filter = state.shown
    when {
        filter == ComposerContactsFilter.Contacts && !state.phonebookGranted -> PhonebookClosed(
            refused = refused,
            accent = accent,
            onAllow = { permission.launch(Manifest.permission.READ_CONTACTS) },
            onSettings = { context.openAppSettings() },
            onSystemPicker = onSystemPicker,
        )
        state.outcome == ComposerPanelSearchOutcome.ELSEWHERE -> ComposerPanelFoundElsewhere(filter.label(), accent, state::searchEverywhere)
        state.outcome == ComposerPanelSearchOutcome.READING -> ComposerPanelReading()
        state.outcome == ComposerPanelSearchOutcome.NOTHING -> ComposerPanelNothingFound(accent, state::clearSearch)
        filter == ComposerContactsFilter.Contacts -> when (state.phonebook?.size) {
            null -> ComposerPanelReading()
            0 -> ContactsNotice(stringResource(R.string.composer_contacts_empty), accent, primary = null, onSystemPicker)
            else -> ContactsList(emptyList(), state.contactsFound, onPick, onPickFriend)
        }
        state.friendsFound.isEmpty() && filter != ComposerContactsFilter.Everywhere -> NoFriendYet(state.friendsRead, accent, onSystemPicker)
        else -> ContactsList(
            friends = state.friendsFound,
            contacts = if (filter == ComposerContactsFilter.Everywhere) state.contactsFound else emptyList(),
            onPick = onPick,
            onPickFriend = onPickFriend,
        )
    }
}

@Composable
private fun PhonebookClosed(refused: Boolean, accent: Color, onAllow: () -> Unit, onSettings: () -> Unit, onSystemPicker: () -> Unit) {
    val exit = if (refused) {
        stringResource(UiR.string.media_permission_open_settings) to onSettings
    } else {
        stringResource(R.string.composer_contacts_allow) to onAllow
    }
    ContactsNotice(stringResource(if (refused) R.string.composer_contacts_refused else R.string.composer_contacts_ask), accent, exit, onSystemPicker)
}

/** Sans ami à montrer : la lecture en cours, aucun ami, ou une liste qui n'a pas pu être lue ; jamais « aucun » sans preuve. */
@Composable
private fun NoFriendYet(read: ComposerFriendsRead, accent: Color, onSystemPicker: () -> Unit) {
    val text = when (read) {
        ComposerFriendsRead.PENDING -> return ComposerPanelReading()
        ComposerFriendsRead.CONFIRMED -> R.string.composer_contacts_no_friends
        ComposerFriendsRead.FAILED -> R.string.composer_contacts_friends_failed
        ComposerFriendsRead.OFFLINE -> R.string.composer_contacts_friends_offline
    }
    ContactsNotice(stringResource(text), accent, primary = null, onSystemPicker)
}

@Composable
private fun ContactsList(
    friends: List<ComposerFriendEntry>,
    contacts: List<AddressBookRow>,
    onPick: (Uri) -> Unit,
    onPickFriend: (FriendRequestUser) -> Unit,
) {
    LazyColumn(Modifier.fillMaxSize()) {
        items(friends, key = { "ami:${it.user.id}" }) { friend ->
            ContactRow(friend.name, friend.user.username.takeIf { it.isNotBlank() }?.let { "@$it" }, onClick = { onPickFriend(friend.user) }) {
                MeeshyAvatar(
                    name = friend.name,
                    context = AvatarContext.Custom(AVATAR.value),
                    presence = rememberPresence(friend.user.id, friend.user.servedPresence()),
                    imageUrl = friend.user.avatar,
                    decorRing = friend.user.avatarRing,
                    circleUserId = friend.user.id,
                )
            }
        }
        items(contacts, key = { it.uri.toString() }) { row ->
            ContactRow(row.name, row.detail, onClick = { onPick(row.uri) }) { MeeshyAvatar(name = row.name, localPhotoUri = row.photo, size = AVATAR) }
        }
    }
}

private val AVATAR = 40.dp

@Composable
private fun ContactRow(name: String, detail: String?, onClick: () -> Unit, avatar: @Composable () -> Unit) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .heightIn(min = 56.dp)
            .clickable(role = Role.Button, onClick = onClick)
            .padding(horizontal = MeeshySpacing.lg, vertical = MeeshySpacing.xs),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.md),
    ) {
        avatar()
        Column(Modifier.weight(1f)) {
            Text(name, color = MeeshyTheme.tokens.textPrimary, style = MaterialTheme.typography.bodyLarge, maxLines = 1, overflow = TextOverflow.Ellipsis)
            detail?.let {
                Text(it, color = MeeshyTheme.tokens.textSecondary, style = MaterialTheme.typography.bodySmall, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
        }
    }
}

@Composable
private fun ContactsNotice(text: String, accent: Color, primary: Pair<String, () -> Unit>?, onSystemPicker: () -> Unit) {
    Column(
        modifier = Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = MeeshySpacing.lg, vertical = MeeshySpacing.md),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(MeeshySpacing.sm, Alignment.CenterVertically),
    ) {
        Text(text, color = MeeshyTheme.tokens.textSecondary, style = MaterialTheme.typography.bodyMedium, textAlign = TextAlign.Center)
        val colors = ButtonDefaults.buttonColors(containerColor = accent)
        if (primary == null) {
            Button(onClick = onSystemPicker, colors = colors) { Text(stringResource(UiR.string.composer_drawer_door_contact)) }
        } else {
            Button(onClick = primary.second, colors = colors) { Text(primary.first) }
            TextButton(onClick = onSystemPicker) { Text(stringResource(UiR.string.composer_drawer_door_contact), color = accent) }
        }
    }
}

internal fun Context.readsAddressBook(): Boolean =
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
