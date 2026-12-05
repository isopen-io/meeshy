package me.meeshy.app.conversations

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.padding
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
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import me.meeshy.feature.conversations.R
import me.meeshy.sdk.model.conversationlist.ConversationHeaderAction
import me.meeshy.sdk.model.conversationlist.ConversationHeaderMetrics
import me.meeshy.sdk.model.conversationlist.conversationHeaderActions
import me.meeshy.sdk.model.game.FriendsAttention
import me.meeshy.ui.component.chrome.CollapsibleHeader
import me.meeshy.ui.component.chrome.FriendsAttentionAnchor
import me.meeshy.ui.component.kit.MeeshyGlassButton
import me.meeshy.ui.component.kit.MeeshyGlassButtonSize
import me.meeshy.ui.icons.MeeshyIcons

private fun ConversationHeaderAction.glassSize(): MeeshyGlassButtonSize =
    if (isPrimary) MeeshyGlassButtonSize.S44 else MeeshyGlassButtonSize.S36

private fun ConversationHeaderAction.spacing(): Modifier =
    Modifier.padding(horizontal = ConversationHeaderMetrics.marginDp(this).dp)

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
                ConversationHeaderAction.LOCK_SECURITY_MENU -> LockSecurityMenu(
                    canUnlockAll = state.canUnlockAll,
                    canChange = state.canChangeMasterPin,
                    canRemove = state.canRemoveMasterPin,
                    onUnlockAll = onUnlockAll,
                    onChange = onChangeMasterPin,
                    onRemove = onRemoveMasterPin,
                    enabled = actionsVisible,
                    modifier = action.spacing(),
                )
                ConversationHeaderAction.FRIENDS_MAP -> MeeshyGlassButton(
                    icon = MeeshyIcons.Location,
                    label = stringResource(R.string.conversations_header_friends_map),
                    onClick = onOpenFriendsMap,
                    enabled = actionsVisible,
                    size = action.glassSize(),
                    modifier = action.spacing(),
                )
                ConversationHeaderAction.FRIENDS -> FriendsHeaderButton(
                    attention = friendsAttention,
                    onClick = onOpenFriends,
                    enabled = actionsVisible,
                    modifier = action.spacing(),
                )
                ConversationHeaderAction.CREATE_SHARE_LINK -> MeeshyGlassButton(
                    icon = Icons.Filled.AddLink,
                    label = stringResource(R.string.conversations_create_share_link),
                    onClick = onOpenShareLinkPicker,
                    enabled = actionsVisible,
                    size = action.glassSize(),
                    modifier = action.spacing(),
                )
                ConversationHeaderAction.NEW_CONVERSATION -> MeeshyGlassButton(
                    icon = Icons.Filled.Add,
                    label = stringResource(R.string.conversations_new),
                    onClick = onNewConversation,
                    enabled = actionsVisible,
                    size = action.glassSize(),
                    modifier = action.spacing(),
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
internal fun FriendsHeaderButton(
    attention: FriendsAttention,
    onClick: () -> Unit,
    enabled: Boolean = true,
    modifier: Modifier = Modifier,
) {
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
    Box(modifier) {
        FriendsAttentionAnchor(attention) {
            MeeshyGlassButton(
                icon = Icons.Filled.People,
                label = label,
                onClick = onClick,
                enabled = enabled,
                size = ConversationHeaderAction.FRIENDS.glassSize(),
            )
        }
    }
}

/**
 * Le menu ⋯ des entrées de sécurité, rares (parité iOS Réglages) : « Tout déverrouiller » tant qu'une conversation est
 * verrouillée, puis changer ou retirer le code principal. Un rendu bête : les décisions vivent sur
 * [ConversationListUiState] ; ce menu ne fait que dessiner et transmettre. L'ouverture est un état local, refermé à
 * chaque choix.
 */
@Composable
internal fun LockSecurityMenu(
    canUnlockAll: Boolean,
    canChange: Boolean,
    canRemove: Boolean,
    onUnlockAll: () -> Unit,
    onChange: () -> Unit,
    onRemove: () -> Unit,
    enabled: Boolean = true,
    modifier: Modifier = Modifier,
) {
    var expanded by remember { mutableStateOf(false) }
    MeeshyGlassButton(
        icon = Icons.Filled.MoreVert,
        label = stringResource(R.string.conversations_lock_security_menu),
        onClick = { expanded = true },
        enabled = enabled,
        size = ConversationHeaderAction.LOCK_SECURITY_MENU.glassSize(),
        modifier = modifier,
    )
    DropdownMenu(expanded = expanded, onDismissRequest = { expanded = false }) {
        if (canUnlockAll) {
            DropdownMenuItem(
                text = { Text(stringResource(R.string.conversations_unlock_all)) },
                leadingIcon = { Icon(Icons.Filled.LockOpen, contentDescription = null) },
                onClick = {
                    expanded = false
                    onUnlockAll()
                },
            )
        }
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
