package me.meeshy.app.conversations.links

import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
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
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import me.meeshy.feature.conversations.R
import me.meeshy.sdk.model.links.LinksHubEntry
import me.meeshy.sdk.model.profile.MyAddress
import me.meeshy.sdk.model.profile.MyAddressDraft
import me.meeshy.sdk.model.profile.MyAddresses
import me.meeshy.ui.accessibility.decorative
import me.meeshy.ui.component.circles.levelTitle
import me.meeshy.ui.component.kit.MeeshyGlassButton
import me.meeshy.ui.component.kit.MeeshyGlassButtonKind
import me.meeshy.ui.component.kit.MeeshyGlassButtonSize
import me.meeshy.ui.component.kit.MeeshyReorderLabels
import me.meeshy.ui.component.kit.MeeshyReorderList
import me.meeshy.ui.component.kit.MeeshySectionHeader
import me.meeshy.ui.component.kit.MeeshyTicket
import me.meeshy.ui.component.kit.MeeshyTicketSize
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme

/** Ce que la section fait au serveur, par le rédacteur de [LinksHubViewModel] : chaque geste est déjà peint quand il part. */
internal class AddressActions(
    val save: (id: String?, draft: MyAddressDraft) -> Unit,
    val setShown: (id: String, shown: Boolean) -> Unit,
    val delete: (id: String) -> Unit,
    val move: (from: Int, to: Int) -> Unit,
)

private sealed interface AddressDialog {
    data object None : AddressDialog
    data object Creating : AddressDialog
    data class Editing(val address: MyAddress) : AddressDialog
    data class Deleting(val address: MyAddress) : AddressDialog
}

/**
 * « Mes adresses » : une rangée de billets compacts, chacun ouvre son site hors de Meeshy ; « + » en ajoute une (titre, adresse,
 * glyphe, cercle qui la voit) et le crayon ouvre la liste réordonnable (K52) où l'on modifie, masque, supprime et change l'ordre.
 * La section est toujours posée : sans adresse, sa première rangée EST l'invitation à en ajouter une. Une adresse masquée sur la
 * fiche reste ici, dite en toutes lettres — son propriétaire la retrouve.
 */
@Composable
internal fun LinksAddressesSection(addresses: List<MyAddress>, actions: AddressActions, modifier: Modifier = Modifier) {
    val accent = linkAccent(LinksHubEntry.TRACKING.accentHex)
    var managing by rememberSaveable { mutableStateOf(false) }
    var dialog by remember { mutableStateOf<AddressDialog>(AddressDialog.None) }
    val canManage = addresses.isNotEmpty()

    Column(modifier, verticalArrangement = Arrangement.spacedBy(MeeshySpacing.sm)) {
        MeeshySectionHeader(
            title = stringResource(R.string.links_face_addresses_title),
            count = addresses.size,
            accessory = {
                Row(horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.sm)) {
                    if (canManage) {
                        MeeshyGlassButton(
                            icon = if (managing) MeeshyIcons.Check else MeeshyIcons.Edit,
                            label = stringResource(if (managing) R.string.links_face_address_done else R.string.links_face_address_manage),
                            onClick = { managing = !managing },
                            kind = MeeshyGlassButtonKind.Soft,
                            size = MeeshyGlassButtonSize.S36,
                            tint = accent,
                        )
                    }
                    MeeshyGlassButton(
                        icon = MeeshyIcons.Add,
                        label = stringResource(R.string.links_face_address_add),
                        onClick = { dialog = AddressDialog.Creating },
                        kind = MeeshyGlassButtonKind.Soft,
                        size = MeeshyGlassButtonSize.S36,
                        tint = accent,
                    )
                }
            },
        )
        when {
            addresses.isEmpty() -> MeeshyTicket(
                title = stringResource(R.string.links_face_address_empty),
                code = stringResource(R.string.links_face_address_add),
                tint = accent,
                size = MeeshyTicketSize.Compact,
                onPress = { dialog = AddressDialog.Creating },
            )
            managing -> MyAddressesManageList(
                addresses = addresses,
                accent = accent,
                actions = actions,
                onEdit = { dialog = AddressDialog.Editing(it) },
                onDelete = { dialog = AddressDialog.Deleting(it) },
            )
            else -> AddressTickets(addresses)
        }
    }

    when (val shown = dialog) {
        AddressDialog.None -> Unit
        AddressDialog.Creating -> MyAddressEditorSheet(
            initial = MyAddressDraft(),
            isNew = true,
            accent = accent,
            onDismiss = { dialog = AddressDialog.None },
            onSave = { draft -> actions.save(null, draft); dialog = AddressDialog.None },
        )
        is AddressDialog.Editing -> MyAddressEditorSheet(
            initial = MyAddressDraft.of(shown.address),
            isNew = false,
            accent = accent,
            onDismiss = { dialog = AddressDialog.None },
            onSave = { draft -> actions.save(shown.address.id, draft); dialog = AddressDialog.None },
        )
        is AddressDialog.Deleting -> DeleteAddressDialog(
            address = shown.address,
            onConfirm = { actions.delete(shown.address.id); dialog = AddressDialog.None },
            onDismiss = { dialog = AddressDialog.None },
        )
    }
}

@Composable
private fun AddressTickets(addresses: List<MyAddress>) {
    val context = LocalContext.current
    val hidden = stringResource(R.string.links_face_address_hidden)
    LazyRow(horizontalArrangement = Arrangement.spacedBy(10.dp), contentPadding = PaddingValues(bottom = 4.dp)) {
        items(addresses, key = { it.id }) { address ->
            val host = MyAddresses.host(address.url)
            MeeshyTicket(
                title = address.title,
                code = host,
                tint = linkAccent(LinksHubEntry.TRACKING.accentHex),
                size = MeeshyTicketSize.Compact,
                figureCaption = if (address.isShown) null else hidden,
                statusLabel = if (address.isShown) null else hidden,
                label = stringResource(R.string.links_face_address_a11y, address.title, host),
                onPress = { openOutside(context, address.url) },
            )
        }
    }
}

/** La liste réordonnable : l'ordre se règle au doigt, à la voix (monter, descendre) et au clavier, par le MÊME geste du kit (K52). */
@Composable
private fun MyAddressesManageList(
    addresses: List<MyAddress>,
    accent: Color,
    actions: AddressActions,
    onEdit: (MyAddress) -> Unit,
    onDelete: (MyAddress) -> Unit,
) {
    val context = LocalContext.current
    val labels = MeeshyReorderLabels(
        up = stringResource(R.string.links_face_address_move_up),
        down = stringResource(R.string.links_face_address_move_down),
        toStart = stringResource(R.string.links_face_address_move_to_start),
        toEnd = stringResource(R.string.links_face_address_move_to_end),
        moved = { item, position, count -> context.getString(R.string.links_face_address_moved, item, position, count) },
    )
    val pending = addresses.indices.filter { MyAddresses.isPending(addresses[it].id) }.toSet()
    MeeshyReorderList(
        items = addresses,
        itemLabel = { it.title },
        labels = labels,
        onMove = actions.move,
        enabled = pending.isEmpty(),
        pending = pending,
        tint = accent,
    ) { address, _ ->
        AddressManageRow(address, accent, actions, onEdit, onDelete)
    }
}

@Composable
private fun AddressManageRow(
    address: MyAddress,
    accent: Color,
    actions: AddressActions,
    onEdit: (MyAddress) -> Unit,
    onDelete: (MyAddress) -> Unit,
) {
    val isPending = MyAddresses.isPending(address.id)
    val circle = levelTitle(address.circle, null)
    val status = when {
        isPending -> stringResource(R.string.links_face_address_pending)
        !address.isShown -> stringResource(R.string.links_face_address_hidden)
        else -> circle
    }
    Row(
        modifier = Modifier.fillMaxWidth(),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.sm),
    ) {
        Icon(address.glyph.icon(), contentDescription = null, tint = accent, modifier = Modifier.decorative())
        Column(Modifier.weight(1f)) {
            Text(
                address.title,
                style = MaterialTheme.typography.bodyMedium,
                fontWeight = FontWeight.SemiBold,
                color = MeeshyTheme.tokens.textPrimary,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            Text(
                "${MyAddresses.host(address.url)} · $status",
                style = MaterialTheme.typography.bodySmall,
                color = MeeshyTheme.tokens.textSecondary,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }
        if (!isPending) {
            val shownLabel = stringResource(
                if (address.isShown) R.string.links_face_address_hide_a11y else R.string.links_face_address_show_a11y,
                address.title,
            )
            MeeshyGlassButton(
                icon = if (address.isShown) MeeshyIcons.Eye else MeeshyIcons.EyeOff,
                label = shownLabel,
                onClick = { actions.setShown(address.id, !address.isShown) },
                kind = MeeshyGlassButtonKind.Soft,
                size = MeeshyGlassButtonSize.S36,
                tint = accent,
            )
            MeeshyGlassButton(
                icon = MeeshyIcons.Edit,
                label = stringResource(R.string.links_face_address_edit_a11y, address.title),
                onClick = { onEdit(address) },
                kind = MeeshyGlassButtonKind.Soft,
                size = MeeshyGlassButtonSize.S36,
                tint = accent,
            )
            MeeshyGlassButton(
                icon = MeeshyIcons.Delete,
                label = stringResource(R.string.links_face_address_delete_a11y, address.title),
                onClick = { onDelete(address) },
                kind = MeeshyGlassButtonKind.Destructive,
                size = MeeshyGlassButtonSize.S36,
            )
        }
    }
}

@Composable
private fun DeleteAddressDialog(address: MyAddress, onConfirm: () -> Unit, onDismiss: () -> Unit) {
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(stringResource(R.string.links_face_address_delete_confirm, address.title)) },
        confirmButton = { TextButton(onClick = onConfirm) { Text(stringResource(R.string.links_face_address_delete)) } },
        dismissButton = { TextButton(onClick = onDismiss) { Text(stringResource(R.string.links_common_cancel)) } },
    )
}

private fun openOutside(context: Context, url: String) {
    runCatching {
        context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    }
}
