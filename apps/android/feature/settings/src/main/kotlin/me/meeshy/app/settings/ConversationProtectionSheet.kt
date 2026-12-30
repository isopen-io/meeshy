package me.meeshy.app.settings

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import me.meeshy.feature.settings.R
import me.meeshy.sdk.model.lock.ConversationProtections
import me.meeshy.sdk.model.lock.MasterPinRemoval
import me.meeshy.ui.component.kit.MeeshyGroupCard
import me.meeshy.ui.component.kit.MeeshyGroupCardLayout
import me.meeshy.ui.component.kit.MeeshyNote
import me.meeshy.ui.component.kit.MeeshyNoteKind
import me.meeshy.ui.component.kit.MeeshyToggleRow
import me.meeshy.ui.component.kit.MeeshyToggleRowAccessory
import me.meeshy.ui.component.kit.MeeshyToggleRowKind
import me.meeshy.ui.component.lock.ProtectedChatsAccessEditor
import me.meeshy.ui.component.presentation.MeeshyModalSheet
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme

internal const val PROTECTIONS_CHANGE_PIN_TAG = "security-protections-change-pin"
internal const val PROTECTIONS_UNLOCK_ALL_TAG = "security-protections-unlock-all"
internal const val PROTECTIONS_REMOVE_PIN_TAG = "security-protections-remove-pin"

/**
 * « Codes et protections », le code PIN principal saisi (#26785, miroir de `ConversationProtectionSettings` d'iOS) : tout
 * s'allume et s'éteint ici.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun ConversationProtectionSheet(
    protections: ConversationProtections,
    removalRefused: Boolean,
    onEvent: (SecurityLockUiEvent) -> Unit,
    onSetCode: (String) -> Boolean,
    onRemoveCode: () -> Unit,
) {
    MeeshyModalSheet(
        onDismissRequest = { onEvent(SecurityLockUiEvent.CloseProtections) },
        containerColor = MeeshyTheme.tokens.backgroundPrimary,
    ) {
        ConversationProtectionContent(protections, removalRefused, onEvent, onSetCode, onRemoveCode)
    }
}

@Composable
internal fun ConversationProtectionContent(
    protections: ConversationProtections,
    removalRefused: Boolean,
    onEvent: (SecurityLockUiEvent) -> Unit,
    onSetCode: (String) -> Boolean,
    onRemoveCode: () -> Unit,
) {
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .verticalScroll(rememberScrollState())
            .padding(start = MeeshySpacing.lg, end = MeeshySpacing.lg, bottom = MeeshySpacing.xxl),
        verticalArrangement = Arrangement.spacedBy(MeeshySpacing.lg),
    ) {
        Text(
            text = stringResource(R.string.security_protections_title),
            style = MaterialTheme.typography.titleMedium,
            color = MeeshyTheme.tokens.textPrimary,
            modifier = Modifier.semantics { heading() },
        )
        MeeshyGroupCard(overline = stringResource(R.string.security_protections_master_pin), layout = MeeshyGroupCardLayout.Group) {
            MeeshyToggleRow(
                title = stringResource(R.string.security_protections_change_pin),
                icon = MeeshyIcons.LockReset,
                accessory = MeeshyToggleRowAccessory.Chevron,
                onClick = { onEvent(SecurityLockUiEvent.ChangeMasterPin) },
                modifier = Modifier.testTag(PROTECTIONS_CHANGE_PIN_TAG),
            )
        }
        if (protections.offersUnlockAll) UnlockAllCard(protections.protectedCount) { onEvent(SecurityLockUiEvent.UnlockAll) }
        if (protections.offersCodeAccess) {
            ProtectedChatsAccessEditor(asksCode = protections.asksCode, onSetCode = onSetCode, onRemoveCode = onRemoveCode)
        }
        if (protections.masterPinRemoval != MasterPinRemoval.UNAVAILABLE) {
            RemovalCard(isOffered = protections.masterPinRemoval == MasterPinRemoval.OFFERED) { onEvent(SecurityLockUiEvent.RemoveMasterPin) }
        }
        if (removalRefused) {
            MeeshyNote(stringResource(R.string.security_protections_pin_still_needed), kind = MeeshyNoteKind.Warn, announces = true)
        }
    }
}

@Composable
private fun UnlockAllCard(count: Int, onUnlockAll: () -> Unit) {
    var asks by remember { mutableStateOf(false) }
    val action = stringResource(R.string.security_lock_unlock_all)
    MeeshyGroupCard(overline = stringResource(R.string.security_protections_chats), layout = MeeshyGroupCardLayout.Group) {
        MeeshyToggleRow(
            title = action,
            subtitle = pluralStringResource(R.plurals.security_protections_locks, count, count),
            icon = MeeshyIcons.LockOpenFilled,
            kind = MeeshyToggleRowKind.Destructive,
            onClick = { asks = true },
            modifier = Modifier.testTag(PROTECTIONS_UNLOCK_ALL_TAG),
        )
    }
    if (asks) {
        ProtectionConfirmDialog(action, stringResource(R.string.security_protections_unlock_all_message), action, onUnlockAll) { asks = false }
    }
}

@Composable
private fun RemovalCard(isOffered: Boolean, onRemove: () -> Unit) {
    var asks by remember { mutableStateOf(false) }
    val title = stringResource(R.string.security_lock_title_remove_master)
    MeeshyGroupCard(layout = MeeshyGroupCardLayout.Group) {
        MeeshyToggleRow(
            title = title,
            subtitle = stringResource(R.string.security_protections_pin_still_needed).takeUnless { isOffered },
            icon = MeeshyIcons.DeleteFilled,
            kind = MeeshyToggleRowKind.Destructive,
            enabled = isOffered,
            onClick = { asks = true },
            modifier = Modifier.testTag(PROTECTIONS_REMOVE_PIN_TAG),
        )
    }
    if (asks) {
        ProtectionConfirmDialog(
            title = title,
            message = stringResource(R.string.security_protections_remove_message),
            confirm = stringResource(R.string.common_delete),
            onConfirm = onRemove,
        ) { asks = false }
    }
}

@Composable
private fun ProtectionConfirmDialog(title: String, message: String, confirm: String, onConfirm: () -> Unit, onDismiss: () -> Unit) {
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(title) },
        text = { Text(message) },
        confirmButton = {
            TextButton(
                onClick = {
                    onDismiss()
                    onConfirm()
                },
            ) { Text(confirm, color = MeeshyPalette.Error) }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text(stringResource(R.string.security_protections_cancel)) } },
    )
}
