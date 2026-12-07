package me.meeshy.app.contacts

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
import androidx.compose.foundation.lazy.LazyItemScope
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Button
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
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.material.icons.filled.Clear
import androidx.compose.material.icons.filled.People
import androidx.compose.material.icons.filled.SearchOff
import androidx.compose.material3.IconButton
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.State
import androidx.compose.runtime.produceState
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.snapshotFlow
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import me.meeshy.sdk.model.composer.ComposerLaunch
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
import me.meeshy.sdk.model.friend.ConnectionActionRender
import me.meeshy.sdk.model.friend.FriendsListLayout
import me.meeshy.sdk.model.friend.FriendsOrderChoice
import me.meeshy.sdk.model.friend.FriendsOrderHeader
import me.meeshy.ui.component.ConnectionActionChip
import me.meeshy.ui.component.ConnectionFeedbackHost
import me.meeshy.ui.component.FeedbackKind
import me.meeshy.ui.component.FeedbackToastHost
import me.meeshy.ui.component.FeedbackToastRequest
import me.meeshy.ui.component.people.AlphabetIndexRail
import me.meeshy.ui.component.people.AlphabetIndexRailListInset
import me.meeshy.ui.component.people.AlphabetLetterHeader
import me.meeshy.ui.component.kit.MeeshySectionHeader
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
    signalsViewModel: FriendRowSignalsViewModel = hiltViewModel(),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    val signals by signalsViewModel.signals.collectAsStateWithLifecycle()
    val openConversation by rememberUpdatedState(onOpenConversation)
    LaunchedEffect(writeViewModel) { writeViewModel.opened.collect { openConversation?.invoke(it) } }
    var renamingId by rememberSaveable { mutableStateOf<String?>(null) }
    var previewing by remember { mutableStateOf<FriendRequestUser?>(null) }
    val renameToasts = remember(viewModel) {
        viewModel.renameFailures.map { FeedbackToastRequest(R.string.contacts_rename_failed, FeedbackKind.Error) }
    }
    val order = rememberFriendsOrder()
    Box(modifier = Modifier.fillMaxSize()) {
        CompositionLocalProvider(LocalFriendRowSignals provides signals) {
            ContactsListContent(
                state = state,
                onSearch = viewModel::search,
                onRefresh = viewModel::refresh,
                onRetry = viewModel::load,
                onOpenProfile = onOpenProfile,
                onOpenStatus = onOpenStatus ?: onOpenProfile,
                isActive = isActive,
                onCollapseProgressChange = onCollapseProgressChange,
                onPreview = { previewing = it },
                onWrite = if (onOpenConversation != null) writeViewModel::write else null,
                order = order.stored,
                onOrderChange = order.onChange,
            )
            FriendPreviewHost(
                friend = previewing,
                gestures = FriendPreviewGestures(
                    onOpenProfile = onOpenProfile,
                    onWrite = if (onOpenConversation != null) ({ id: String -> writeViewModel.write(id) }) else null,
                    onRename = { renamingId = it },
                ),
                onDismiss = { previewing = null },
            )
        }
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
    onPreview: ((FriendRequestUser) -> Unit)? = null,
    onWrite: ((userId: String, launch: ComposerLaunch?) -> Unit)? = null,
    order: FriendsOrderChoice? = null,
    onOrderChange: (FriendsOrderChoice) -> Unit = {},
) {
    val listState = rememberLazyListState()
    LaunchedEffect(isActive, listState) {
        if (!isActive) return@LaunchedEffect
        snapshotFlow { collapseProgress(listState.firstVisibleItemIndex, listState.firstVisibleItemScrollOffset) }
            .collect(onCollapseProgressChange)
    }
    val now by rememberClockMillis(isActive)
    // Vue Amis v3 (#22741) : « Classer » en tête (L1), puis les filtres par cercle et par présence (M1) — la section
    // « Sur Meeshy » est toujours seule à l'écran. Pendant une recherche, l'ordre de la recherche reste, sans rangée.
    val searching = state.query.isNotBlank()
    var filterKey by rememberSaveable { mutableStateOf<String?>(null) }
    val listing = rememberFriendsListing(
        friends = state.visibleFriends,
        stored = order,
        filterKey = filterKey,
        headed = true,
        isSearching = searching,
        leading = 0,
        nowMillis = now,
    )
    LaunchedEffect(listing.choice, listing.filter) { listState.scrollToItem(0) }
    val listed = !searching && !state.showSkeleton && state.errorMessage == null && listing.layout.friends.isNotEmpty()

    Column(modifier = Modifier.fillMaxSize()) {
        if (state.friends.isNotEmpty() || state.query.isNotEmpty()) {
            SearchField(query = state.query, onChange = onSearch)
        }
        if (listed) {
            FriendsOrderRow(listing = listing, onChange = onOrderChange)
            FriendsFilterRow(listing = listing, onSelect = { filterKey = it.key }, modifier = Modifier.padding(top = 4.dp))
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
                    layout = listing.layout,
                    listState = listState,
                    nowMillis = now,
                    moodEmojiFor = state::moodEmojiFor,
                    onOpenProfile = onOpenProfile,
                    onOpenStatus = onOpenStatus,
                    onPreview = onPreview,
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
internal fun rememberClockMillis(active: Boolean): State<Long> =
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

/**
 * « Sur Meeshy », dans l'ordre du tri choisi (vue Amis v3, L1–L4) : rangés par lettre sous leurs en-têtes sous l'alphabet
 * (vue Amis v2, C3 et E2), l'index alphabétique à droite quand la liste est assez longue pour défiler ; un en-tête par
 * cercle sous le tri par cercle ; aucun en-tête sous les autres tris ; pendant une recherche, l'ordre servi.
 */
@Composable
private fun FriendList(
    layout: FriendsListLayout<FriendRequestUser>,
    listState: androidx.compose.foundation.lazy.LazyListState,
    nowMillis: Long,
    moodEmojiFor: (String) -> String?,
    onOpenProfile: (String) -> Unit,
    onOpenStatus: (String) -> Unit,
    onPreview: ((FriendRequestUser) -> Unit)? = null,
    onWrite: ((userId: String, launch: ComposerLaunch?) -> Unit)? = null,
) {
    val index = layout
    val scope = rememberCoroutineScope()
    val row: @Composable LazyItemScope.(FriendRequestUser) -> Unit = { friend ->
        FriendRow(
            friend,
            moodEmoji = moodEmojiFor(friend.id),
            onClick = { onOpenProfile(friend.id) },
            onMoodClick = { onOpenStatus(friend.id) },
            nowMillis = nowMillis,
            modifier = Modifier.animateItem(),
            onPreview = onPreview?.let { preview -> { preview(friend) } },
            trailing = onWrite?.let { write ->
                @Composable {
                    FriendRowActions(
                        name = friend.shownName,
                        enabled = friend.id.isNotBlank(),
                        onWrite = { launch -> write(friend.id, launch) },
                    )
                }
            },
        )
    }
    Box(modifier = Modifier.fillMaxSize()) {
        LazyColumn(
            state = listState,
            modifier = Modifier.fillMaxSize(),
            contentPadding = PaddingValues(top = 8.dp, bottom = 8.dp, end = if (index.showsRail) AlphabetIndexRailListInset else 0.dp),
        ) {
            layout.groups.forEach { group ->
                when (val header = group.header) {
                    is FriendsOrderHeader.Letter -> item(key = "letter-${header.letter}", contentType = "letter") {
                        AlphabetLetterHeader(letter = header.letter, modifier = Modifier.animateItem())
                    }
                    is FriendsOrderHeader.Circle -> item(key = "circle-${header.level.wire}", contentType = "circle") {
                        MeeshySectionHeader(
                            title = circleGroupTitle(header.level),
                            count = group.items.size,
                            modifier = Modifier.animateItem().padding(horizontal = 16.dp, vertical = 4.dp),
                        )
                    }
                    null -> Unit
                }
                items(group.items, key = { it.id }, contentType = { "friend" }) { row(it) }
            }
        }
        if (index.showsRail) {
            AlphabetIndexRail(
                filled = index.filled,
                onSelect = { letter -> index.headers[letter]?.let { scope.launch { listState.scrollToItem(it) } } },
                modifier = Modifier.align(Alignment.CenterEnd),
            )
        }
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
