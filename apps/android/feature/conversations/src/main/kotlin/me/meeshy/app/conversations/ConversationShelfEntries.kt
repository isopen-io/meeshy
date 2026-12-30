package me.meeshy.app.conversations

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.expandVertically
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.shrinkVertically
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.size
import androidx.compose.material3.Icon
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import me.meeshy.feature.conversations.R
import me.meeshy.sdk.model.conversationlist.ConversationShelf
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.component.kit.MeeshyBadge
import me.meeshy.ui.component.kit.MeeshyBadgeContent
import me.meeshy.ui.component.kit.MeeshyBadgeKind
import me.meeshy.ui.component.kit.MeeshyMedallion
import me.meeshy.ui.component.kit.MeeshyMedallionKind
import me.meeshy.ui.component.kit.MeeshyMedallionShape
import me.meeshy.ui.component.kit.MeeshyPersonRow
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.motion.meeshyEnter
import me.meeshy.ui.motion.meeshyExit
import me.meeshy.ui.theme.MeeshyMotion
import me.meeshy.ui.theme.MeeshyTheme

/** Ce qu'une entrée dit : une ligne utile, et ce qui attend dedans (miroir de `ConversationShelfLine` d'iOS). */
internal data class ConversationShelfLine(val subtitle: Int?, val badge: Int?) {
    companion object {
        fun of(shelf: ConversationShelf, state: ConversationListUiState, isOpen: Boolean): ConversationShelfLine {
            val back = R.string.conversations_shelf_back.takeIf { isOpen }
            return when (shelf) {
                ConversationShelf.ARCHIVES -> ConversationShelfLine(
                    subtitle = if (state.archivedCount == 0) R.string.conversations_shelf_archives_empty else back,
                    badge = state.archivedCount.takeIf { it > 0 },
                )
                ConversationShelf.PROTECTED -> ConversationShelfLine(
                    subtitle = if (state.scope.shelter.protectedIds.isEmpty()) R.string.conversations_shelf_protected_how else back,
                    badge = state.protectedUnread.takeIf { it > 0 },
                )
                ConversationShelf.KERNEL -> ConversationShelfLine(subtitle = R.string.conversations_shelf_kernel_code, badge = null)
            }
        }
    }
}

internal fun ConversationShelf.title(): Int = when (this) {
    ConversationShelf.ARCHIVES -> R.string.conversations_shelf_archives
    ConversationShelf.PROTECTED -> R.string.conversations_shelf_protected
    ConversationShelf.KERNEL -> R.string.conversations_shelf_kernel
}

private fun ConversationShelf.icon(): ImageVector = when (this) {
    ConversationShelf.ARCHIVES -> MeeshyIcons.Archive
    ConversationShelf.PROTECTED -> MeeshyIcons.LockFilled
    ConversationShelf.KERNEL -> MeeshyIcons.ShieldFilled
}

internal fun shelfTag(shelf: ConversationShelf): String = "conversation-shelf-${shelf.name.lowercase()}"

/**
 * Les entrées de rangement, au-dessus de World (#26785) : « Archives » et « Chats protégés » changent ce que la liste
 * montre et se referment au second toucher ; « Chats du Kernel » ouvre le coffre, derrière son code.
 */
@Composable
internal fun ConversationShelfEntries(shelves: ConversationListShelves, state: ConversationListUiState) {
    val reveal by shelves.reveal.collectAsStateWithLifecycle()
    val reduce = LocalReduceMotion.current
    val open = ConversationShelf.open(state.scope, state.selectedFilters)
    Column {
        ConversationShelf.entries.forEach { shelf ->
            AnimatedVisibility(
                visible = reveal.shows(shelf),
                enter = meeshyEnter(reduce, expandVertically(MeeshyMotion.springDefault()) + fadeIn(MeeshyMotion.springDefault())),
                exit = meeshyExit(reduce, shrinkVertically(MeeshyMotion.springDefault()) + fadeOut(MeeshyMotion.springDefault())),
            ) {
                ConversationShelfRow(shelf, ConversationShelfLine.of(shelf, state, open == shelf), open == shelf) { shelves.onTap(shelf) }
            }
        }
    }
}

@Composable
private fun ConversationShelfRow(shelf: ConversationShelf, line: ConversationShelfLine, isOpen: Boolean, onTap: () -> Unit) {
    val title = stringResource(shelf.title())
    val subtitle = line.subtitle?.let { stringResource(it) }
    MeeshyPersonRow(
        title = title,
        subtitle = subtitle,
        showsDivider = false,
        label = listOfNotNull(title, line.badge?.toString(), subtitle).joinToString(", "),
        onPress = onTap,
        modifier = Modifier.testTag(shelfTag(shelf)),
        avatar = {
            MeeshyMedallion(
                icon = shelf.icon(),
                kind = if (isOpen) MeeshyMedallionKind.Accent else MeeshyMedallionKind.Neutral,
                shape = MeeshyMedallionShape.Squircle,
            )
        },
        trailing = { ConversationShelfAccessory(shelf, line.badge, isOpen) },
    )
}

@Composable
private fun ConversationShelfAccessory(shelf: ConversationShelf, badge: Int?, isOpen: Boolean) {
    if (badge != null) {
        MeeshyBadge(
            MeeshyBadgeContent.Count(badge),
            kind = if (shelf == ConversationShelf.PROTECTED) MeeshyBadgeKind.Accent else MeeshyBadgeKind.Neutral,
            modifier = Modifier.clearAndSetSemantics {},
        )
    } else {
        Icon(
            if (isOpen) MeeshyIcons.ChevronUp else MeeshyIcons.ChevronForward,
            contentDescription = null,
            tint = MeeshyTheme.tokens.textSecondary,
            modifier = Modifier.size(CHEVRON_SIZE),
        )
    }
}

private val CHEVRON_SIZE = 18.dp
