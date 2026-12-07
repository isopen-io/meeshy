package me.meeshy.app.conversations

import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.AddLink
import androidx.compose.material.icons.filled.People
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.sp
import me.meeshy.ui.theme.MeeshyGradients
import me.meeshy.ui.theme.NunitoFontFamily
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import me.meeshy.feature.conversations.R
import me.meeshy.sdk.model.game.FriendsAttention
import me.meeshy.ui.component.chrome.CollapsibleHeader
import me.meeshy.ui.component.chrome.CollapsibleHeaderActionButton
import me.meeshy.ui.component.chrome.FriendsAttentionAnchor
import me.meeshy.ui.icons.MeeshyIcons

private val ACTION_DIAMETER = ConversationHeaderMetrics.ACTION_DIAMETER_DP.dp
private val ACTION_ICON = ConversationHeaderMetrics.ACTION_ICON_DP.dp
private val ACTION_GAP = ConversationHeaderMetrics.ACTION_GAP_DP.dp

@Composable
internal fun ConversationListHeader(
    scrollProgress: Float,
    actionsVisible: Boolean,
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
        titleView = { ChatsTitle(stringResource(R.string.conversations_title)) },
    ) {
        Row(
            horizontalArrangement = Arrangement.spacedBy(ACTION_GAP),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            conversationHeaderActions().forEach { action ->
                when (action) {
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
                    ConversationHeaderAction.NEW_CONVERSATION -> NewConversationHeaderButton(
                        onNewConversation = onNewConversation,
                        onCreateShareLink = onOpenShareLinkPicker,
                        enabled = actionsVisible,
                    )
                }
            }
        }
    }
}

/** Le titre « Chats » d'iOS (`MeeshyFont.displaySize`, gras arrondi, dégradé indigo 500 → 700), sur une ligne. */
@Composable
private fun ChatsTitle(title: String) {
    Text(
        text = title,
        style = TextStyle(
            fontFamily = NunitoFontFamily,
            fontSize = ConversationHeaderMetrics.TITLE_SP.sp,
            fontWeight = FontWeight.Bold,
            brush = MeeshyGradients.brand,
        ),
        maxLines = 1,
        softWrap = false,
        modifier = Modifier.semantics { heading() },
    )
}

/**
 * Le bouton Amis (#21316, #21604) : ouvre la vue Amis et porte ce qui y attend — le chiffre des demandes reçues et de
 * l'invitation en duo, la flamme d'un duo dont ma part reste à faire, la flamme ambre d'une amitié à tenir aujourd'hui
 * quand rien n'attend de réponse (vue Amis v2, D2).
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
        streak = stringResource(R.string.conversations_header_friends_streak),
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
 * Le « + » de l'en-tête Chats, à l'iso d'iOS (#21857) : un toucher ouvre la nouvelle conversation ; l'appui long ouvre
 * le menu « Créer un lien de partage », geste rare qui n'a plus de disque à lui. TalkBack atteint l'entrée du menu par
 * une action personnalisée du bouton, sans avoir à trouver l'appui long.
 */
@Composable
internal fun NewConversationHeaderButton(
    onNewConversation: () -> Unit,
    onCreateShareLink: () -> Unit,
    enabled: Boolean = true,
) {
    var menuOpen by remember { mutableStateOf(false) }
    val createShareLink = stringResource(R.string.conversations_create_share_link)
    Box {
        CollapsibleHeaderActionButton(
            icon = Icons.Filled.Add,
            contentDescription = stringResource(R.string.conversations_new),
            onClick = onNewConversation,
            enabled = enabled,
            diameter = ACTION_DIAMETER,
            iconSize = ACTION_ICON,
            hapticOnClick = true,
            onLongClick = { menuOpen = true },
            onLongClickLabel = createShareLink,
            modifier = Modifier.semantics {
                customActions = listOf(
                    CustomAccessibilityAction(createShareLink) {
                        onCreateShareLink()
                        true
                    },
                )
            },
        )
        DropdownMenu(expanded = menuOpen, onDismissRequest = { menuOpen = false }) {
            DropdownMenuItem(
                text = { Text(createShareLink) },
                leadingIcon = { Icon(Icons.Filled.AddLink, contentDescription = null) },
                onClick = {
                    menuOpen = false
                    onCreateShareLink()
                },
            )
        }
    }
}
