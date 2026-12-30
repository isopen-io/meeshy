package me.meeshy.app.kernel

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.testTag
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.coroutines.flow.Flow
import me.meeshy.feature.kernel.R
import me.meeshy.sdk.model.ApiConversation
import me.meeshy.sdk.model.displayedAvatar
import me.meeshy.sdk.model.displayedAvatarRing
import me.meeshy.sdk.model.isoToEpochMillisOrNull
import me.meeshy.sdk.theme.accentHex
import me.meeshy.sdk.theme.displayTitle
import me.meeshy.sdk.theme.otherParticipantUserId
import me.meeshy.ui.component.MeeshyAvatar
import me.meeshy.ui.component.kit.MeeshyBadge
import me.meeshy.ui.component.kit.MeeshyBadgeContent
import me.meeshy.ui.component.kit.MeeshyBadgeKind
import me.meeshy.ui.component.kit.MeeshyMedallion
import me.meeshy.ui.component.kit.MeeshyMedallionKind
import me.meeshy.ui.component.kit.MeeshyMedallionShape
import me.meeshy.ui.component.kit.MeeshyMedallionSize
import me.meeshy.ui.component.kit.MeeshyPersonRow
import me.meeshy.ui.component.kit.MeeshyPersonRowOutfit
import me.meeshy.ui.component.rememberPresence
import me.meeshy.ui.haptics.rememberMeeshyHaptics
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.hexColor

/** Ce que la puce « Chats » lit et fait ; absente quand on choisit une pièce à envoyer. */
internal class KernelChatsActions(
    val rows: Flow<List<KernelChatRow>>,
    val readerId: String?,
    val now: () -> Long,
    val open: (String) -> Unit,
    /** `false` : le chat est resté dans le Kernel. */
    val takeOut: (String) -> Boolean,
)

internal fun kernelChatTag(conversationId: String) = "kernel-chat-$conversationId"

/**
 * La puce « Chats » (#26785, miroir de `KernelChatsShelf` d'iOS). Le Kernel ouvert vaut leur code : un toucher ouvre le
 * chat, un balayage le rend aux chats protégés.
 */
@Composable
internal fun KernelChatList(chats: KernelChatsActions) {
    val rows by chats.rows.collectAsStateWithLifecycle(initialValue = null)
    val haptics = rememberMeeshyHaptics()
    val takeOut: (String) -> Unit = { id -> if (chats.takeOut(id)) haptics.success() else haptics.error() }
    val listed = rows
    when {
        listed == null -> KernelKeptPlaceholders()
        listed.isEmpty() -> KeptEmpty(MeeshyIcons.ChatBubble, stringResource(R.string.kernel_chats_empty))
        else -> LazyColumn(modifier = Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = MeeshySpacing.md)) {
            items(listed, key = { it.id }) { row -> SweptChat(row, chats, onTakeOut = { takeOut(row.id) }) }
        }
    }
}

/** Une ligne : un seul élément pour un lecteur d'écran, qui la sort du Kernel sans balayer. */
@Composable
private fun SweptChat(row: KernelChatRow, chats: KernelChatsActions, onTakeOut: () -> Unit) {
    val label = stringResource(R.string.kernel_chats_takeOut)
    val conversation = row.conversation
    val name = conversation?.displayTitle(chats.readerId) ?: stringResource(R.string.kernel_chats_unread)
    val unread = conversation?.unreadCount ?: 0
    val day = isoToEpochMillisOrNull(conversation?.lastMessage?.createdAt)?.let { keptDay(it, chats.now()) }
    val open = { chats.open(row.id) }
    SweptRow(MeeshyIcons.LockFilled, MeeshyPalette.Indigo500, onTakeOut) {
        Box(
            Modifier.clearAndSetSemantics {
                testTag = kernelChatTag(row.id)
                role = Role.Button
                contentDescription = listOfNotNull(name, unread.takeIf { it > 0 }?.toString(), day).joinToString(", ")
                onClick { open(); true }
                customActions = listOf(CustomAccessibilityAction(label) { onTakeOut(); true })
            },
        ) {
            if (conversation == null) UnreadChatRow(name, open) else ChatRow(conversation, name, day, chats.readerId, open)
        }
    }
}

@Composable
private fun ChatRow(conversation: ApiConversation, name: String, day: String?, readerId: String?, onOpen: () -> Unit) {
    val unread = conversation.unreadCount
    MeeshyPersonRow(
        title = name,
        subtitle = day,
        onPress = onOpen,
        avatar = {
            MeeshyAvatar(
                name = name,
                size = 44.dp,
                containerColor = hexColor(conversation.accentHex()),
                imageUrl = conversation.displayedAvatar(readerId),
                presence = rememberPresence(conversation.otherParticipantUserId(readerId)),
                decorRing = conversation.displayedAvatarRing(readerId),
            )
        },
        trailing = if (unread > 0) {
            { MeeshyBadge(MeeshyBadgeContent.Count(unread), kind = MeeshyBadgeKind.Accent) }
        } else {
            null
        },
    )
}

@Composable
private fun UnreadChatRow(name: String, onOpen: () -> Unit) = MeeshyPersonRow(
    title = name,
    outfit = MeeshyPersonRowOutfit.Muted,
    onPress = onOpen,
    avatar = {
        MeeshyMedallion(
            icon = MeeshyIcons.ChatBubble,
            kind = MeeshyMedallionKind.Neutral,
            shape = MeeshyMedallionShape.Squircle,
            size = MeeshyMedallionSize.S44,
        )
    },
)
