package me.meeshy.app.chat.capture

import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.snapshotFlow
import kotlinx.coroutines.flow.distinctUntilChanged
import me.meeshy.app.chat.ChatListItem

/** Les messages des rangées visibles, [items] étant la liste que rend la `LazyColumn`. */
internal fun LazyListState.visibleMessageIds(items: List<ChatListItem>): List<String> =
    layoutInfo.visibleItemsInfo.mapNotNull { info -> (items.getOrNull(info.index) as? ChatListItem.Message)?.bubble?.messageId }

/**
 * Dit à [note] les messages que l'affichage de [listState] montre, et plus rien dès que [isShown] tombe (un panneau opaque ou
 * un plein écran le couvre) ou qu'il quitte la composition. Lu sans recomposer.
 */
@Composable
internal fun ReportMessagesOnScreen(
    listState: LazyListState,
    isShown: Boolean,
    note: (List<String>) -> Unit,
    visibleIds: (LazyListState) -> List<String>,
) {
    val shown by rememberUpdatedState(isShown)
    val currentNote by rememberUpdatedState(note)
    val currentIds by rememberUpdatedState(visibleIds)
    LaunchedEffect(listState) {
        try {
            snapshotFlow { if (shown) currentIds(listState) else emptyList() }
                .distinctUntilChanged()
                .collect { currentNote(it) }
        } finally {
            currentNote(emptyList())
        }
    }
}
