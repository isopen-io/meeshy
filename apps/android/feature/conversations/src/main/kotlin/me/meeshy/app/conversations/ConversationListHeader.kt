package me.meeshy.app.conversations

import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.AddLink
import androidx.compose.material.icons.filled.LockOpen
import androidx.compose.material.icons.filled.LockReset
import androidx.compose.material.icons.filled.People
import androidx.compose.material.icons.filled.MoreVert
import androidx.compose.material.icons.filled.NoEncryption
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.remember
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import me.meeshy.feature.conversations.R
import me.meeshy.sdk.model.game.FriendsAttention
import me.meeshy.ui.component.chrome.CollapsibleHeader
import me.meeshy.ui.component.chrome.CollapsibleHeaderActionButton
import me.meeshy.ui.component.chrome.FriendsAttentionAnchor
import me.meeshy.ui.icons.MeeshyIcons

private val ACTION_DIAMETER = ConversationHeaderMetrics.ACTION_DIAMETER_DP.dp
private val ACTION_ICON = ConversationHeaderMetrics.ACTION_ICON_DP.dp

@Composable
internal fun ConversationListHeader(
    state: ConversationListUiState,
    scrollProgress: Float,
    actionsVisible: Boolean,
    onUnlockAll: () -> Unit,
    onChangeMasterPin: () -> Unit,
    onRemoveMasterPin: () -> Unit,
    onOpenShareLinkPicker: () -> Unit,
    onNewConversation: () -> Unit,
    scrollOffsetDp: Float? = null,
    pinnedBand: (@Composable (reveal: Float) -> Unit)? = null,
    friendsAttention: FriendsAttention = FriendsAttention.None,
    onOpenFriendsMap: () -> Unit = {},
    onOpenFriends: () -> Unit = {},
) {
    CollapsibleHeader(
        title = stringResource(R.string.conversations_title),
        scrollProgress = scrollProgress,
        actionsVisible = actionsVisible,
        scrollOffsetDp = scrollOffsetDp,
        titleAccessory = pinnedBand,
    ) {
        conversationHeaderActions(state.canUnlockAll, state.hasMasterPin).forEach { action ->
            when (action) {
                // A global "unlock all" affordance surfaces only while at least one
                // conversation is locked (parity iOS Settings, which offers unlock-all
                // contextually); hidden otherwise so the header stays quiet.
                ConversationHeaderAction.UNLOCK_ALL -> CollapsibleHeaderActionButton(
                    icon = Icons.Filled.LockOpen,
                    contentDescription = stringResource(R.string.conversations_unlock_all),
                    onClick = onUnlockAll,
                    enabled = actionsVisible,
                    diameter = ACTION_DIAMETER,
                    iconSize = ACTION_ICON,
                    hapticOnClick = true,
                )
                // Master-PIN management (parity iOS Settings): surfaces once a master PIN
                // exists; "Remove" additionally hides while any conversation is locked.
                ConversationHeaderAction.LOCK_SECURITY_MENU -> LockSecurityMenu(
                    canChange = state.canChangeMasterPin,
                    canRemove = state.canRemoveMasterPin,
                    onChange = onChangeMasterPin,
                    onRemove = onRemoveMasterPin,
                    enabled = actionsVisible,
                )
                ConversationHeaderAction.FRIENDS_MAP -> CollapsibleHeaderActionButton(
                    icon = MeeshyIcons.Location, // le pin 📍 (iOS `mappin.and.ellipse`), et non plus le plan replié
                    contentDescription = stringResource(R.string.conversations_header_friends_map),
                    onClick = onOpenFriendsMap,
                    enabled = actionsVisible,
                    diameter = ACTION_DIAMETER,
                    iconSize = ACTION_ICON,
                    hapticOnClick = true,
                )
                ConversationHeaderAction.FRIENDS -> FriendsHeaderButton(
                    attention = friendsAttention,
                    onClick = onOpenFriends,
                    enabled = actionsVisible,
                )
                ConversationHeaderAction.CREATE_SHARE_LINK -> CollapsibleHeaderActionButton(
                    icon = Icons.Filled.AddLink,
                    contentDescription = stringResource(R.string.conversations_create_share_link),
                    onClick = onOpenShareLinkPicker,
                    enabled = actionsVisible,
                    diameter = ACTION_DIAMETER,
                    iconSize = ACTION_ICON,
                    hapticOnClick = true,
                )
                ConversationHeaderAction.NEW_CONVERSATION -> CollapsibleHeaderActionButton(
                    icon = Icons.Filled.Add,
                    contentDescription = stringResource(R.string.conversations_new),
                    onClick = onNewConversation,
                    enabled = actionsVisible,
                    diameter = ACTION_DIAMETER,
                    iconSize = ACTION_ICON,
                    hapticOnClick = true,
                )
            }
        }
    }
}

/**
 * Le bouton Amis (#21316, #21604) : ouvre la vue Amis et porte ce qui y attend — le chiffre des demandes reçues et de
 * l'invitation en duo, la flamme d'un duo dont ma part reste à faire.
 */
@Composable
internal fun FriendsHeaderButton(attention: FriendsAttention, onClick: () -> Unit, enabled: Boolean = true) {
    val base = if (attention.requests <= 0) {
        stringResource(R.string.conversations_header_friends)
    } else {
        stringResource(R.string.conversations_header_friends_pending, attention.requests)
    }
    val label = attention.spoken(
        base = base,
        invited = stringResource(R.string.conversations_header_friends_duo_invited),
        playing = stringResource(R.string.conversations_header_friends_duo_play),
    )
    FriendsAttentionAnchor(attention) {
        CollapsibleHeaderActionButton(
            icon = Icons.Filled.People,
            contentDescription = label,
            onClick = onClick,
            enabled = enabled,
            diameter = ACTION_DIAMETER,
            iconSize = ACTION_ICON,
            hapticOnClick = true,
        )
    }
}

/**
 * Master-PIN management overflow (parity iOS Settings → change / remove master PIN).
 * A dumb renderer: the enablement decisions live on [ConversationListUiState]
 * ([ConversationListUiState.canChangeMasterPin] / [canRemoveMasterPin]); this only draws
 * the menu and forwards the intent. Menu-open is local UI state, closed after each pick.
 */
@Composable
internal fun LockSecurityMenu(
    canChange: Boolean,
    canRemove: Boolean,
    onChange: () -> Unit,
    onRemove: () -> Unit,
    enabled: Boolean = true,
) {
    var expanded by remember { mutableStateOf(false) }
    CollapsibleHeaderActionButton(
        icon = Icons.Filled.MoreVert,
        contentDescription = stringResource(R.string.conversations_lock_security_menu),
        onClick = { expanded = true },
        enabled = enabled,
        diameter = ACTION_DIAMETER,
        iconSize = ACTION_ICON,
        hapticOnClick = true,
    )
    DropdownMenu(expanded = expanded, onDismissRequest = { expanded = false }) {
        if (canChange) {
            DropdownMenuItem(
                text = { Text(stringResource(R.string.conversations_change_master_pin)) },
                leadingIcon = { Icon(Icons.Filled.LockReset, contentDescription = null) },
                onClick = {
                    expanded = false
                    onChange()
                },
            )
        }
        if (canRemove) {
            DropdownMenuItem(
                text = { Text(stringResource(R.string.conversations_remove_master_pin)) },
                leadingIcon = { Icon(Icons.Filled.NoEncryption, contentDescription = null) },
                onClick = {
                    expanded = false
                    onRemove()
                },
            )
        }
    }
}
