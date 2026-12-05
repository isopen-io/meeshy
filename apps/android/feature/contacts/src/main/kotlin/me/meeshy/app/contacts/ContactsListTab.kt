package me.meeshy.app.contacts

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.combinedClickable
import androidx.compose.ui.semantics.Role
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowRight
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Button
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Search
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.material.icons.filled.Clear
import androidx.compose.material.icons.filled.Edit
import androidx.compose.material.icons.filled.People
import androidx.compose.material.icons.filled.SearchOff
import androidx.compose.material3.IconButton
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.State
import androidx.compose.runtime.produceState
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import kotlinx.coroutines.delay
import me.meeshy.sdk.model.PresenceLastSeen
import me.meeshy.sdk.model.composer.ComposerLaunch
import me.meeshy.sdk.model.avatar.AvatarContext
import me.meeshy.sdk.model.friend.ContactList
import me.meeshy.sdk.model.friend.ContactPresenceCaption
import me.meeshy.ui.component.MeeshySkeletonBox
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import kotlinx.coroutines.flow.map
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import me.meeshy.feature.contacts.R
import me.meeshy.sdk.model.FriendRequestUser
import me.meeshy.sdk.model.friend.servedPresence
import me.meeshy.sdk.model.friend.resolvedName
import me.meeshy.sdk.theme.DynamicColorGenerator
import me.meeshy.sdk.model.friend.ConnectionActionRender
import me.meeshy.ui.component.ConnectionActionChip
import me.meeshy.ui.component.ConnectionFeedbackHost
import me.meeshy.ui.component.FeedbackKind
import me.meeshy.ui.component.FeedbackToastHost
import me.meeshy.ui.component.FeedbackToastRequest
import me.meeshy.ui.component.MeeshyAvatar
import me.meeshy.ui.component.rememberPresence
import me.meeshy.ui.theme.hexColor
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshyTheme

/**
 * « Mes amis » (V2 de la planche des vues complexes) — the online-first friend list with search, driven by
 * [ContactsListViewModel]. Cache-first: a skeleton shows only on a cold empty load; a populated roster paints
 * immediately.
 *
 * No local filter rail any more (#21588) : the Online / Offline filters left the screen (presence stays on each
 * row), and the list holds ONE section (« Sur Meeshy ») — under the three sections a view needs, no section rail
 * is posed (law 15). The host supplies [onOpenStatus] (the mood status viewer; the profile opens when absent) and
 * the collapse report for its header.
 */
@Composable
fun ContactsListTab(
    onOpenProfile: (String) -> Unit = {},
    onOpenStatus: ((String) -> Unit)? = null,
    isActive: Boolean = true,
    onCollapseProgressChange: (Float) -> Unit = {},
    onOpenConversation: ((conversationId: String) -> Unit)? = null,
    viewModel: ContactsListViewModel = hiltViewModel(),
    connectionViewModel: ConnectionActionViewModel = hiltViewModel(),
    writeViewModel: SuggestionWriteViewModel = hiltViewModel(),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    val openConversation by rememberUpdatedState(onOpenConversation)
    LaunchedEffect(writeViewModel) { writeViewModel.opened.collect { openConversation?.invoke(it) } }
    var renamingId by rememberSaveable { mutableStateOf<String?>(null) }
    val renameToasts = remember(viewModel) {
        viewModel.renameFailures.map { FeedbackToastRequest(R.string.contacts_rename_failed, FeedbackKind.Error) }
    }
    Box(modifier = Modifier.fillMaxSize()) {
        ContactsListContent(
            state = state,
            onSearch = viewModel::search,
            onRefresh = viewModel::refresh,
            onRetry = viewModel::load,
            onOpenProfile = onOpenProfile,
            onOpenStatus = onOpenStatus ?: onOpenProfile,
            isActive = isActive,
            onCollapseProgressChange = onCollapseProgressChange,
            onRename = { renamingId = it },
            onWrite = if (onOpenConversation != null) writeViewModel::write else null,
        )
        ConnectionFeedbackHost(feedback = connectionViewModel.feedback)
        FeedbackToastHost(toasts = renameToasts)
    }
    state.friends.firstOrNull { it.id == renamingId }?.let { friend ->
        ContactNameDialog(
            friend = friend,
            onSave = { name ->
                viewModel.rename(friend.id, name)
                renamingId = null
            },
            onDismiss = { renamingId = null },
        )
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun ContactsListContent(
    state: ContactsListUiState,
    onSearch: (String) -> Unit,
    onRefresh: () -> Unit,
    onRetry: () -> Unit,
    onOpenProfile: (String) -> Unit,
    onOpenStatus: (String) -> Unit,
    isActive: Boolean = true,
    onCollapseProgressChange: (Float) -> Unit = {},
    onRename: ((userId: String) -> Unit)? = null,
    onWrite: ((userId: String, launch: ComposerLaunch?) -> Unit)? = null,
) {
    val listState = rememberLazyListState()
    LaunchedEffect(isActive, listState) {
        if (!isActive) return@LaunchedEffect
        snapshotFlow { collapseProgress(listState.firstVisibleItemIndex, listState.firstVisibleItemScrollOffset) }
            .collect(onCollapseProgressChange)
    }
    val now by rememberClockMillis(isActive)

    Column(modifier = Modifier.fillMaxSize()) {
        if (state.friends.isNotEmpty() || state.query.isNotEmpty()) {
            SearchField(query = state.query, onChange = onSearch)
        }
        PullToRefreshBox(
            isRefreshing = state.isRefreshing,
            onRefresh = onRefresh,
            modifier = Modifier.fillMaxSize(),
        ) {
            when {
                state.showSkeleton -> RosterSkeleton()
                state.errorMessage != null -> ErrorState(onRetry = onRetry)
                state.isEmpty -> EmptyMessage(Icons.Filled.People, stringResource(R.string.contacts_list_empty))
                state.isFilteredEmpty ->
                    EmptyMessage(Icons.Filled.SearchOff, stringResource(R.string.contacts_list_filtered_empty))
                else -> FriendList(
                    friends = state.visibleFriends,
                    listState = listState,
                    nowMillis = now,
                    moodEmojiFor = state::moodEmojiFor,
                    onOpenProfile = onOpenProfile,
                    onOpenStatus = onOpenStatus,
                    onRename = onRename,
                    onWrite = onWrite,
                )
            }
        }
    }
}

/** Header collapse report: 0 at rest, 1 once the list has scrolled a header's height. */
internal fun collapseProgress(firstVisibleIndex: Int, firstVisibleOffsetPx: Int): Float =
    if (firstVisibleIndex > 0) 1f else (firstVisibleOffsetPx / COLLAPSE_RANGE_PX).coerceIn(0f, 1f)

private const val COLLAPSE_RANGE_PX = 240f
private const val CLOCK_TICK_MILLIS = 30_000L

/** The shared wall clock of the roster: last-seen captions age without any new event. */
@Composable
private fun rememberClockMillis(active: Boolean): State<Long> =
    produceState(System.currentTimeMillis(), active) {
        while (active) {
            delay(CLOCK_TICK_MILLIS)
            value = System.currentTimeMillis()
        }
    }

@Composable
private fun SearchField(query: String, onChange: (String) -> Unit) {
    OutlinedTextField(
        value = query,
        onValueChange = onChange,
        singleLine = true,
        leadingIcon = { Icon(Icons.Filled.Search, contentDescription = null) },
        trailingIcon = {
            if (query.isNotEmpty()) {
                IconButton(onClick = { onChange("") }) {
                    Icon(Icons.Filled.Clear, contentDescription = stringResource(R.string.contacts_search_clear))
                }
            }
        },
        placeholder = { Text(stringResource(R.string.contacts_search_hint)) },
        modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = 16.dp, vertical = 8.dp),
    )
}

@Composable
private fun RosterSkeleton() {
    Column(modifier = Modifier.fillMaxSize().padding(vertical = 8.dp)) {
        repeat(SKELETON_ROWS) {
            Row(
                modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                MeeshySkeletonBox(modifier = Modifier.size(44.dp), shape = CircleShape)
                Spacer(Modifier.width(12.dp))
                Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    MeeshySkeletonBox(modifier = Modifier.width(140.dp).height(14.dp))
                    MeeshySkeletonBox(modifier = Modifier.width(90.dp).height(10.dp))
                }
            }
        }
    }
}

private const val SKELETON_ROWS = 8

@Composable
private fun FriendList(
    friends: List<FriendRequestUser>,
    listState: androidx.compose.foundation.lazy.LazyListState,
    nowMillis: Long,
    moodEmojiFor: (String) -> String?,
    onOpenProfile: (String) -> Unit,
    onOpenStatus: (String) -> Unit,
    onRename: ((userId: String) -> Unit)? = null,
    onWrite: ((userId: String, launch: ComposerLaunch?) -> Unit)? = null,
) {
    LazyColumn(
        state = listState,
        modifier = Modifier.fillMaxSize(),
        contentPadding = PaddingValues(vertical = 8.dp),
    ) {
        items(friends, key = { it.id }, contentType = { "friend" }) { friend ->
            FriendRow(
                friend,
                moodEmoji = moodEmojiFor(friend.id),
                onClick = { onOpenProfile(friend.id) },
                onMoodClick = { onOpenStatus(friend.id) },
                nowMillis = nowMillis,
                modifier = Modifier.animateItem(),
                onRename = onRename?.let { rename -> { rename(friend.id) } },
                trailing = onWrite?.let { write ->
                    @Composable {
                        FriendRowActions(
                            name = friend.resolvedName.ifBlank { friend.username.ifBlank { "?" } },
                            enabled = friend.id.isNotBlank(),
                            onWrite = { launch -> write(friend.id, launch) },
                        )
                    }
                },
            )
        }
    }
}

/**
 * A contact row — iOS `ContactRow`: the row opens the profile, the mood emoji opens the
 * status, the caption says « En ligne » (green) or « Vu il y a… » (muted), a chevron ends it.
 * A presence the server did not serve draws no dot and no caption. With [onRename], a long press
 * opens the row menu and its « Renommer » (#21419) ; the name shown is the contact name when the
 * reader gave one (`resolvedName`).
 */
@OptIn(ExperimentalFoundationApi::class)
@Composable
internal fun FriendRow(
    friend: FriendRequestUser,
    moodEmoji: String?,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    onMoodClick: (() -> Unit)? = null,
    nowMillis: Long = System.currentTimeMillis(),
    onRename: (() -> Unit)? = null,
    trailing: (@Composable () -> Unit)? = null,
) {
    var menuOpen by remember { mutableStateOf(false) }
    val renameLabel = stringResource(R.string.contacts_rename_action)
    val name = friend.resolvedName.ifBlank { friend.username.ifBlank { "?" } }
    val presence = rememberPresence(friend.id, friend.servedPresence())
    val caption = ContactList.caption(presence, friend.lastActiveAt, nowMillis)
    val statusText = captionText(caption)
    val a11y = stringResource(
        R.string.contacts_list_row_a11y,
        name,
        friend.username,
        statusText ?: stringResource(R.string.contacts_list_offline_lower),
    )
    Box(modifier = modifier.fillMaxWidth()) {
        Row(modifier = Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            Row(
                modifier = Modifier
                    .weight(1f)
                    .combinedClickable(
                        enabled = friend.id.isNotBlank(),
                        role = Role.Button,
                        onLongClickLabel = renameLabel.takeIf { onRename != null },
                        onLongClick = onRename?.let { { menuOpen = true } },
                        onClick = onClick,
                    )
                    .semantics(mergeDescendants = true) { contentDescription = a11y }
                    .padding(start = 16.dp, end = if (trailing == null) 16.dp else 4.dp, top = 8.dp, bottom = 8.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                MeeshyAvatar(
                    name = name,
                    context = AvatarContext.UserListItem,
                    containerColor = hexColor(DynamicColorGenerator.colorForName(friend.id.ifBlank { name })),
                    presence = presence,
                    moodEmoji = moodEmoji,
                    onMoodTap = onMoodClick,
                    imageUrl = friend.avatar,
                )
                Spacer(Modifier.width(12.dp))
                Column(modifier = Modifier.weight(1f)) {
                    Text(
                        text = name,
                        style = MaterialTheme.typography.bodyLarge,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                    friend.username.takeIf { it.isNotBlank() }?.let {
                        Text(
                            text = "@$it",
                            style = MaterialTheme.typography.bodySmall,
                            color = MeeshyTheme.tokens.textSecondary,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                    }
                    statusText?.let {
                        Text(
                            text = it,
                            style = MaterialTheme.typography.labelSmall,
                            color = if (caption == ContactPresenceCaption.Online) MeeshyTheme.tokens.success
                            else MeeshyTheme.tokens.textMuted,
                            maxLines = 1,
                        )
                    }
                }
                if (trailing == null) {
                    Icon(
                        imageVector = Icons.AutoMirrored.Filled.KeyboardArrowRight,
                        contentDescription = null,
                        tint = MeeshyTheme.tokens.textSecondary,
                    )
                }
            }
            trailing?.invoke()
        }
        if (onRename != null) {
            DropdownMenu(expanded = menuOpen, onDismissRequest = { menuOpen = false }) {
                DropdownMenuItem(
                    text = { Text(renameLabel) },
                    leadingIcon = { Icon(Icons.Filled.Edit, contentDescription = null) },
                    onClick = {
                        menuOpen = false
                        onRename()
                    },
                )
            }
        }
    }
}

@Composable
private fun captionText(caption: ContactPresenceCaption): String? = when (caption) {
    ContactPresenceCaption.None -> null
    ContactPresenceCaption.Online -> stringResource(R.string.contacts_list_online)
    is ContactPresenceCaption.LastSeen -> when (val since = caption.since) {
        PresenceLastSeen.Online -> stringResource(R.string.contacts_list_online)
        is PresenceLastSeen.MinutesAgo -> stringResource(R.string.contacts_list_last_seen_minutes, since.value)
        is PresenceLastSeen.HoursAgo -> stringResource(R.string.contacts_list_last_seen_hours, since.value)
        is PresenceLastSeen.DaysAgo -> stringResource(R.string.contacts_list_last_seen_days, since.value)
    }
}

@Composable
private fun ErrorState(onRetry: () -> Unit) {
    Centered {
        Column(horizontalAlignment = Alignment.CenterHorizontally) {
            Text(
                text = stringResource(R.string.contacts_list_error),
                style = MaterialTheme.typography.bodyLarge,
                color = MeeshyTheme.tokens.textSecondary,
            )
            Spacer(Modifier.height(12.dp))
            Button(onClick = onRetry) { Text(stringResource(R.string.contacts_list_retry)) }
        }
    }
}

@Composable
private fun EmptyMessage(icon: androidx.compose.ui.graphics.vector.ImageVector, message: String) {
    Centered {
        Column(horizontalAlignment = Alignment.CenterHorizontally, modifier = Modifier.padding(32.dp)) {
            Icon(icon, contentDescription = null, tint = MeeshyTheme.tokens.textMuted, modifier = Modifier.size(40.dp))
            Spacer(Modifier.height(12.dp))
            Text(
                text = message,
                style = MaterialTheme.typography.bodyLarge,
                color = MeeshyTheme.tokens.textSecondary,
            )
        }
    }
}

@Composable
private fun Centered(content: @Composable () -> Unit) {
    Box(modifier = Modifier.fillMaxSize(), contentAlignment = Alignment.Center) { content() }
}
