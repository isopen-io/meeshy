package me.meeshy.app.kernel

import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import me.meeshy.core.kernel.screen.KernelHomeChip
import me.meeshy.core.kernel.vault.KernelKeptEntry
import me.meeshy.core.kernel.vault.KernelKeptGroup
import me.meeshy.core.kernel.vault.KernelKeptState
import me.meeshy.core.kernel.vault.KernelKeptSummary
import me.meeshy.core.kernel.vault.KernelSeparateFolder
import me.meeshy.feature.kernel.R
import me.meeshy.ui.component.composer.ComposerConfirmationDialog
import me.meeshy.ui.component.kit.MeeshyMedallion
import me.meeshy.ui.component.kit.MeeshyMedallionKind
import me.meeshy.ui.component.kit.MeeshyPersonRow
import me.meeshy.ui.component.kit.MeeshyPersonRowOutfit
import me.meeshy.ui.component.kit.MeeshySectionHeader
import me.meeshy.ui.component.kit.MeeshySectionHeaderForm
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshySpacing

/** La puce « Conversations » (#26081, miroir de `KernelKeptList` d'iOS) : les messages gardés, rangés par conversation d'origine. */
@Composable
internal fun KernelKeptConversations(
    state: KernelKeptState,
    actions: KernelKeptActions,
    now: () -> Long,
    deletes: Boolean,
    apart: KernelSeparateFolder? = null,
    onOpen: (KernelKeptEntry) -> Unit,
) {
    var asked by remember { mutableStateOf<KernelKeptEntry?>(null) }
    KernelKeptShelfView(
        chip = KernelHomeChip.CONVERSATIONS,
        state = state,
        actions = actions,
        emptyIcon = MeeshyIcons.ChatBubble,
        empty = stringResource(R.string.kernel_kept_empty),
        failed = stringResource(R.string.kernel_kept_list_failed),
        apart = apart,
    ) { entries ->
        KernelKeptGroup.arrange(entries).forEach { group ->
            header(group)
            items(group.entries, key = { it.id }) { entry ->
                KernelKeptRow(onDelete = { asked = entry }.takeIf { deletes && state.canDelete(entry) }) {
                    KeptMessageRow(entry, now(), onOpen = { onOpen(entry) }.takeIf { entry.summary is KernelKeptSummary.Message })
                }
            }
        }
    }
    asked?.let { entry ->
        KernelKeptDeleteQuestion(
            onDelete = {
                asked = null
                actions.delete(entry)
            },
            onDismiss = { asked = null },
        )
    }
}

private fun LazyListScope.header(group: KernelKeptGroup) = item(key = "group-${group.conversationId}") {
    MeeshySectionHeader(
        title = when {
            group.conversationId == null -> stringResource(R.string.kernel_kept_group_other)
            else -> group.title ?: stringResource(R.string.kernel_kept_group_untitled)
        },
        form = MeeshySectionHeaderForm.Overline,
        modifier = Modifier.fillMaxWidth().padding(start = MeeshySpacing.lg, end = MeeshySpacing.lg, top = MeeshySpacing.md),
    )
}

/** Une ligne de l'écran, dite deux fois : à l'œil, puis au lecteur d'écran, le jour en dernier. Un lien a sa carte ([KernelBookmarkCard]) ; ici, il vient d'une version plus récente. */
@Composable
internal fun KeptMessageRow(entry: KernelKeptEntry, now: Long, onOpen: (() -> Unit)?) {
    val message = entry.summary as? KernelKeptSummary.Message
    val day = (message?.sentAtEpochMs ?: entry.createdAtEpochMs)?.let { keptDay(it, now) }
    val title = when {
        message != null -> message.author.ifBlank { stringResource(R.string.kernel_kept_author_unknown) }
        entry.summary == KernelKeptSummary.Newer || entry.summary is KernelKeptSummary.Link -> stringResource(R.string.kernel_kept_newer)
        else -> stringResource(R.string.kernel_kept_unreadable)
    }
    val said = message?.let { it.excerpt?.replace('\n', ' ') ?: stringResource(keptKind(it.messageType)) }
    MeeshyPersonRow(
        title = title,
        subtitle = listOfNotNull(day, said).joinToString(" · ").ifEmpty { null },
        outfit = if (message == null) MeeshyPersonRowOutfit.Muted else MeeshyPersonRowOutfit.Normal,
        label = listOfNotNull(title, said, day).joinToString(", "),
        onPress = onOpen,
        avatar = {
            MeeshyMedallion(
                icon = message?.let { keptIcon(it.messageType) } ?: MeeshyIcons.ChatBubble,
                kind = if (message == null) MeeshyMedallionKind.Neutral else MeeshyMedallionKind.Accent,
            )
        },
    )
}

@Composable
internal fun KernelKeptDeleteQuestion(onDelete: () -> Unit, onDismiss: () -> Unit) {
    ComposerConfirmationDialog(
        title = stringResource(R.string.kernel_kept_delete_question),
        destructiveLabel = stringResource(R.string.kernel_takeOut),
        onDestructive = onDelete,
        safeLabel = stringResource(R.string.kernel_selection_cancel),
        onSafe = onDismiss,
        onDismissRequest = onDismiss,
    )
}
