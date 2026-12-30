package me.meeshy.app.contacts

import androidx.compose.foundation.background
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.Dp
import me.meeshy.sdk.model.FriendRequestUser
import me.meeshy.sdk.model.appearance.AvatarRingDesign
import me.meeshy.sdk.model.avatar.AvatarContext
import me.meeshy.sdk.model.composer.ComposerLaunch
import me.meeshy.sdk.model.friend.AlphabetGroup
import me.meeshy.sdk.model.friend.FriendSuggestionFace
import me.meeshy.sdk.model.rail.SectionRailState
import me.meeshy.ui.accessibility.decorative
import me.meeshy.ui.appearance.rememberAvatarRing
import me.meeshy.ui.component.MeeshyAvatar
import me.meeshy.ui.component.avatar.avatarDecoratedSpill
import me.meeshy.ui.component.people.FriendSuggestionBanner
import me.meeshy.ui.component.people.FriendSuggestionCountryFlag
import me.meeshy.ui.component.people.FriendSuggestionLanguageBadges
import me.meeshy.ui.component.people.friendSuggestionAccent
import me.meeshy.ui.theme.MeeshyIconSize
import me.meeshy.ui.theme.MeeshyOpacity
import me.meeshy.ui.theme.MeeshyRadius
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyItemScope
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.rememberLazyListState
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.filterIsInstance
import androidx.compose.runtime.snapshotFlow
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.interaction.DragInteraction
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import me.meeshy.feature.contacts.R
import me.meeshy.ui.component.ConnectionFeedbackHost
import me.meeshy.ui.component.FeedbackKind
import me.meeshy.ui.component.FeedbackToastHost
import me.meeshy.ui.component.FeedbackToastRequest
import me.meeshy.ui.component.people.AlphabetIndexRail
import me.meeshy.ui.component.people.AlphabetIndexRailListInset
import me.meeshy.ui.component.people.AlphabetLetterHeader
import me.meeshy.ui.component.people.ConnectControl
import me.meeshy.ui.component.people.PeopleListSkeleton
import me.meeshy.ui.component.people.PeopleSearchField
import me.meeshy.ui.component.people.friendSuggestionReasonText
import me.meeshy.ui.component.kit.MeeshyGlass
import me.meeshy.ui.component.kit.MeeshyGlassTone
import me.meeshy.ui.component.kit.MeeshySectionHeader
import me.meeshy.ui.haptics.rememberMeeshyHaptics
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshyFontSize
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme

/** Les gestes de la vue Amis, regroupés pour que la projection reste une fonction de l'état. */
internal data class FriendsTabActions(
    val onQueryChanged: (String) -> Unit = {},
    val onToggleInvite: () -> Unit = {},
    val onEmailChanged: (String) -> Unit = {},
    val onSendEmail: () -> Unit = {},
    val onPhoneChanged: (String) -> Unit = {},
    val onSendSms: () -> Unit = {},
    val onRefresh: () -> Unit = {},
    val onRetry: () -> Unit = {},
    val onAcceptRequest: (requestId: String) -> Unit = {},
    val onDeclineRequest: (requestId: String) -> Unit = {},
    val onCancelRequest: (requestId: String) -> Unit = {},
    val onAdd: (userId: String) -> Unit = {},
    val onAcceptUser: (userId: String) -> Unit = {},
    val onDeclineUser: (userId: String) -> Unit = {},
    val onCancelUser: (userId: String) -> Unit = {},
    val onDismissSuggestion: (userId: String) -> Unit = {},
    val onWrite: (userId: String) -> Unit = {},
    val onOpenProfile: (userId: String) -> Unit = {},
    /** Écrire à un ami (#22022) ; [ComposerLaunch] = ce que le composeur lance à l'ouverture (caméra, pièces jointes). */
    val onWriteFriend: (userId: String, launch: ComposerLaunch?) -> Unit = { _, _ -> },
    /** L'aperçu d'un ami au long press (vue Amis v2, B1–B2). */
    val onPreviewFriend: (friend: FriendRequestUser) -> Unit = {},
)

/**
 * La vue Amis (#21317, #22022) : les anciens onglets Demandes et Découvrir et mes amis en UNE liste. Recherche en tête
 * (à partir de deux caractères), le rail de sections dessous (planche des vues complexes, #21605), puis « À répondre »,
 * « Amis » (mes amis, puis les demandes envoyées sous « En attente ») et « Suggestions », chacune masquée quand elle est
 * vide ; la vue s'ouvre sur la puce « Amis ». L'icône à côté de la recherche ouvre les invitations par e-mail et par
 * SMS. Les amis viennent de [ContactsListViewModel] (la source de « Mes amis », cache d'abord), les demandes de
 * [RequestsViewModel], les suggestions et la recherche de [DiscoverViewModel] : aucun état n'est dupliqué ici.
 */
@Composable
fun FriendsTab(
    onOpenProfile: (String) -> Unit = {},
    onOpenConversation: (conversationId: String) -> Unit = {},
    requestsViewModel: RequestsViewModel = hiltViewModel(),
    discoverViewModel: DiscoverViewModel = hiltViewModel(),
    contactsViewModel: ContactsListViewModel = hiltViewModel(),
    writeViewModel: SuggestionWriteViewModel = hiltViewModel(),
    signalsViewModel: FriendRowSignalsViewModel = hiltViewModel(),
) {
    val requests by requestsViewModel.state.collectAsStateWithLifecycle()
    val signals by signalsViewModel.signals.collectAsStateWithLifecycle()
    val discover by discoverViewModel.state.collectAsStateWithLifecycle()
    val contacts by contactsViewModel.state.collectAsStateWithLifecycle()
    val friends = remember(contacts.friends, contacts.filter, contacts.query) { contacts.visibleFriends }
    val haptics = rememberMeeshyHaptics()
    val context = LocalContext.current
    var inviteOpen by rememberSaveable { mutableStateOf(false) }
    var previewing by remember { mutableStateOf<FriendRequestUser?>(null) }
    var renamingId by rememberSaveable { mutableStateOf<String?>(null) }
    val renameToasts = remember(contactsViewModel) {
        contactsViewModel.renameFailures.map { FeedbackToastRequest(R.string.contacts_rename_failed, FeedbackKind.Error) }
    }
    val openConversation by rememberUpdatedState(onOpenConversation)

    LaunchedEffect(writeViewModel) { writeViewModel.opened.collect { openConversation(it) } }

    LaunchedEffect(discover.isSearchActive) { if (!discover.isSearchActive) discoverViewModel.loadSuggestions() }
    LaunchedEffect(discoverViewModel, haptics) {
        discoverViewModel.effects.collect { effect ->
            when (effect) {
                DiscoverEffect.Success -> haptics.success()
                DiscoverEffect.Failure -> haptics.error()
            }
        }
    }

    Box(modifier = Modifier.fillMaxSize()) {
        CompositionLocalProvider(LocalFriendRowSignals provides signals) {
            FriendsContent(
                requests = requests,
                discover = discover,
                friends = friends,
                friendsSettled = contacts.rosterSettled,
                inviteOpen = inviteOpen,
                actions = FriendsTabActions(
                    onQueryChanged = discoverViewModel::onQueryChanged,
                    onToggleInvite = { inviteOpen = !inviteOpen },
                    onEmailChanged = discoverViewModel::onEmailTextChanged,
                    onSendEmail = discoverViewModel::sendEmailInvitation,
                    onPhoneChanged = discoverViewModel::onPhoneTextChanged,
                    onSendSms = {
                        if (discover.canSendSms && !sendSmsInvite(context, discover.phoneText, discover.smsInviteLink)) {
                            discoverViewModel.onSmsUnavailable()
                        }
                    },
                    onRefresh = {
                        requestsViewModel.load()
                        discoverViewModel.refresh()
                        contactsViewModel.refresh()
                    },
                    onRetry = discoverViewModel::retry,
                    onAcceptRequest = { requestsViewModel.accept(it) },
                    onDeclineRequest = { requestsViewModel.decline(it) },
                    onCancelRequest = { requestsViewModel.cancel(it) },
                    onAdd = discoverViewModel::connect,
                    onAcceptUser = discoverViewModel::acceptReceived,
                    onDeclineUser = discoverViewModel::decline,
                    onCancelUser = discoverViewModel::cancel,
                    onDismissSuggestion = discoverViewModel::dismissSuggestion,
                    onWrite = { writeViewModel.write(it) },
                    onOpenProfile = onOpenProfile,
                    onWriteFriend = writeViewModel::write,
                    onPreviewFriend = { previewing = it },
                ),
            )
            FriendPreviewHost(
                friend = previewing,
                gestures = FriendPreviewGestures(
                    onOpenProfile = onOpenProfile,
                    onWrite = { writeViewModel.write(it) },
                    onRename = { renamingId = it },
                ),
                onDismiss = { previewing = null },
            )
        }
        ConnectionFeedbackHost(feedback = requestsViewModel.feedback)
        ConnectionFeedbackHost(feedback = discoverViewModel.connectionFeedback)
        FeedbackToastHost(toasts = renameToasts)
    }
    contacts.friends.firstOrNull { it.id == renamingId }?.let { friend ->
        ContactNameDialog(
            friend = friend,
            onSave = { name ->
                contactsViewModel.rename(friend.id, name)
                renamingId = null
            },
            onDismiss = { renamingId = null },
        )
    }
}

/**
 * La projection pure de la vue : la recherche et le rail restent en tête (loi 1), la liste défile dessous. Pendant
 * une recherche, les résultats remplacent les sections et le rail se retire (loi 9) ; sous « Tout », les sections se
 * suivent ; une puce n'affiche que sa section. La vue s'ouvre sur « Amis » dès que sa section paraît (#22022).
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun FriendsContent(
    requests: RequestsUiState,
    discover: DiscoverUiState,
    inviteOpen: Boolean,
    actions: FriendsTabActions,
    friends: List<FriendRequestUser> = emptyList(),
    friendsSettled: Boolean = true,
) {
    val sections = FriendsSections.of(requests, discover, friends)
    val rail = rememberSectionRail(sections.railSections, isSearching = discover.isSearchActive, openOn = FriendsSections.FRIENDS)
    // Changer de puce rouvre la liste en tête : sans cela, la liste resterait calée sur la ligne gardée (la section
    // quittée) et « Tout » rendrait les premières sections hors de l'écran.
    val listState = rememberLazyListState()
    LaunchedEffect(rail.state.active) { listState.scrollToItem(0) }
    // Tant que l'utilisateur n'a pas fait défiler, la liste reste en tête pendant que ses sections arrivent (#22153) :
    // sinon elle garde l'ancrage de la première ligne arrivée (« En attente ») et s'ouvre sous le titre « Amis ».
    // Toucher l'index alphabétique vaut un défilement de l'utilisateur : une arrivée de lignes ne le ramène plus en tête.
    var railUsed by remember { mutableStateOf(false) }
    KeepListOnTopUntilDragged(listState, released = railUsed)
    val index = rememberFriendsIndex(sections, rail.state, discover.isSearchActive, invites = if (inviteOpen) 2 else 0)
    val scope = rememberCoroutineScope()
    Column(modifier = Modifier.fillMaxSize()) {
        SearchAndInviteRow(query = discover.query, onQueryChanged = actions.onQueryChanged, onToggleInvite = actions.onToggleInvite)
        SectionRailRow(rail = rail, title = { friendsSectionTitle(it) }, modifier = Modifier.padding(top = MeeshySpacing.xs))
        PullToRefreshBox(
            isRefreshing = discover.isRefreshing,
            onRefresh = actions.onRefresh,
            modifier = Modifier.weight(1f).fillMaxWidth(),
        ) {
            LazyColumn(
                state = listState,
                modifier = Modifier.fillMaxSize(),
                contentPadding = PaddingValues(
                    top = MeeshySpacing.sm,
                    bottom = MeeshySpacing.xxxl,
                    end = if (index.showsRail) AlphabetIndexRailListInset else 0.dp,
                ),
                verticalArrangement = Arrangement.spacedBy(MeeshySpacing.md),
            ) {
                if (inviteOpen) {
                    item(key = "friends-invite-email", contentType = "invite") {
                        EmailInviteCard(
                            discover.emailText,
                            discover.ownEmail,
                            discover.isSendingInvite,
                            actions.onEmailChanged,
                            actions.onSendEmail,
                        )
                    }
                    item(key = "friends-invite-sms", contentType = "invite") {
                        SmsInviteCard(discover.phoneText, actions.onPhoneChanged, actions.onSendSms)
                    }
                }
                when {
                    discover.isSearchActive -> resultsSection(
                        discover, actions.onRetry, actions.onAdd, actions.onAcceptUser, actions.onDeclineUser, actions.onCancelUser,
                        actions.onOpenProfile,
                    )
                    FriendsSections.showsSkeleton(requests, discover, friends, friendsSettled) ->
                        item(key = "friends-skeleton", contentType = "state") { PeopleListSkeleton() }
                    sections.isEmpty -> item(key = "friends-empty", contentType = "state") { FriendsEmpty() }
                    else -> friendsSections(sections, rail.state, actions, index.groups)
                }
            }
            if (index.showsRail) {
                AlphabetIndexRail(
                    filled = index.filled,
                    onSelect = { letter ->
                        railUsed = true
                        index.headers[letter]?.let { scope.launch { listState.scrollToItem(it) } }
                    },
                    modifier = Modifier.align(Alignment.CenterEnd),
                )
            }
        }
    }
}

/** Garde la liste en tête à chaque arrivée de lignes, jusqu'au premier glissé de l'utilisateur (ou [released]). */
@Composable
private fun KeepListOnTopUntilDragged(listState: LazyListState, released: Boolean = false) {
    var dragged by remember { mutableStateOf(false) }
    LaunchedEffect(listState) {
        listState.interactionSource.interactions.filterIsInstance<DragInteraction.Start>().first()
        dragged = true
    }
    val kept = !dragged && !released
    LaunchedEffect(listState, kept) {
        if (!kept) return@LaunchedEffect
        snapshotFlow { listState.layoutInfo.totalItemsCount }.collect { listState.scrollToItem(0) }
    }
}

/** Le titre d'une section de la vue Amis : le même libellé pour son titre et pour sa puce (loi 12). */
@Composable
private fun friendsSectionTitle(key: String): String = when (key) {
    FriendsSections.TO_ANSWER -> stringResource(R.string.contacts_friends_section_to_answer)
    FriendsSections.FRIENDS -> stringResource(R.string.contacts_tab_friends)
    else -> stringResource(R.string.contacts_discover_suggestions_title)
}

private fun LazyListScope.friendsSections(
    sections: FriendsSections,
    rail: SectionRailState<String>,
    actions: FriendsTabActions,
    groups: List<AlphabetGroup<FriendRequestUser>>?,
) {
    if (sections.toAnswer.isNotEmpty() && rail.shows(FriendsSections.TO_ANSWER)) {
        item(key = "friends-title-to-answer", contentType = "title") {
            SectionTitle(friendsSectionTitle(FriendsSections.TO_ANSWER), sections.toAnswer.size)
        }
        items(sections.toAnswer, key = { "to-answer-${it.id}" }, contentType = { "received" }) { request ->
            ReceivedRequestRow(
                request = request,
                onAccept = { actions.onAcceptRequest(request.id) },
                onDecline = { actions.onDeclineRequest(request.id) },
                onOpenProfile = { actions.onOpenProfile(request.senderId) },
                modifier = Modifier.animateItem(),
            )
        }
    }
    if (sections.hasFriendsSection && rail.shows(FriendsSections.FRIENDS)) friendsSection(sections, actions, groups)
    if (sections.suggestions.isNotEmpty() && rail.shows(FriendsSections.SUGGESTIONS)) {
        item(key = "friends-title-suggestions", contentType = "title") {
            SectionTitle(friendsSectionTitle(FriendsSections.SUGGESTIONS), sections.suggestions.size)
        }
        items(sections.suggestions, key = { "suggestion-${it.user.id}" }, contentType = { "suggestion" }) { row ->
            SuggestionRow(row = row, actions = actions, modifier = Modifier.animateItem())
        }
    }
}

/**
 * La section « Amis » (#22022) : mes amis, chacun avec ses boutons « écrire » et « caméra », puis les demandes que
 * j'ai envoyées sous le sous-titre « En attente » et son compte (`MeeshySectionHeader`), en lignes plates (#22117).
 */
private fun LazyListScope.friendsSection(
    sections: FriendsSections,
    actions: FriendsTabActions,
    groups: List<AlphabetGroup<FriendRequestUser>>?,
) {
    item(key = "friends-title-friends", contentType = "title") {
        SectionTitle(friendsSectionTitle(FriendsSections.FRIENDS), sections.friends.size)
    }
    if (groups == null) {
        items(sections.friends, key = { "friend-${it.id}" }, contentType = { "friend" }) { friend -> FriendLine(friend, actions) }
    } else {
        groups.forEach { group ->
            item(key = "friends-letter-${group.letter}", contentType = "letter") {
                AlphabetLetterHeader(letter = group.letter, modifier = Modifier.animateItem())
            }
            items(group.items, key = { "friend-${it.id}" }, contentType = { "friend" }) { friend -> FriendLine(friend, actions) }
        }
    }
    if (sections.pending.isEmpty()) return
    item(key = "friends-title-pending", contentType = "subtitle") {
        SectionTitle(stringResource(R.string.contacts_discover_pending), sections.pending.size)
    }
    items(sections.pending, key = { "pending-${it.id}" }, contentType = { "sent" }) { request ->
        SentRequestRow(
            request = request,
            onCancel = { actions.onCancelRequest(request.id) },
            onOpenProfile = { actions.onOpenProfile(request.receiverId) },
            modifier = Modifier.animateItem(),
        )
    }
}

/** Un ami de la section « Amis » : sa ligne, ses boutons « écrire » et « caméra », son aperçu au long press. */
@Composable
private fun LazyItemScope.FriendLine(friend: FriendRequestUser, actions: FriendsTabActions) {
    FriendRow(
        friend = friend,
        moodEmoji = null,
        onClick = { actions.onOpenProfile(friend.id) },
        modifier = Modifier.animateItem(),
        onPreview = { actions.onPreviewFriend(friend) },
        trailing = {
            FriendRowActions(
                name = friend.shownName,
                enabled = friend.id.isNotBlank(),
                onWrite = { launch -> actions.onWriteFriend(friend.id, launch) },
            )
        },
    )
}

@Composable
private fun SearchAndInviteRow(query: String, onQueryChanged: (String) -> Unit, onToggleInvite: () -> Unit) {
    Row(
        modifier = Modifier.fillMaxWidth().padding(start = MeeshySpacing.lg, end = MeeshySpacing.sm, top = MeeshySpacing.sm),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.xs),
    ) {
        PeopleSearchField(
            query = query,
            onQueryChange = onQueryChanged,
            placeholder = stringResource(R.string.contacts_discover_search_hint),
            modifier = Modifier.weight(1f),
        )
        IconButton(onClick = onToggleInvite) {
            Icon(
                imageVector = MeeshyIcons.PersonAdd,
                contentDescription = stringResource(R.string.contacts_friends_invite_a11y),
                tint = MeeshyPalette.Indigo500,
            )
        }
    }
}

/** L'en-tête d'une section de la vue Amis, avec son compte (iso `FriendsSectionList.header` iOS : `MeeshySectionHeader`). */
@Composable
private fun SectionTitle(text: String, count: Int) {
    MeeshySectionHeader(
        title = text,
        count = count,
        modifier = Modifier.padding(start = MeeshySpacing.lg, end = MeeshySpacing.lg, top = MeeshySpacing.md),
    )
}

/**
 * Une personne proposée (#21346), sur UNE ligne de verre teintée de son accent, comme `FriendSuggestionRow` iOS
 * (#21930) : sa photo dans le contour qu'elle a équipé, son nom, le drapeau de son pays quand il diffère de celui du
 * lecteur, la raison la plus forte et ses langues sous le nom, puis « Écrire », le contrôle de connexion et « écarter ». Toucher
 * l'identité ouvre le profil. Aucune présence n'y figure : le contrat n'en sert pas.
 */
@Composable
private fun SuggestionRow(row: DiscoverRow, actions: FriendsTabActions, modifier: Modifier = Modifier) {
    val user = row.user
    val name = user.displayName?.takeIf { it.isNotBlank() } ?: user.username.ifBlank { "?" }
    val face = remember(row.suggestion) { row.suggestion?.face ?: FriendSuggestionFace() }
    val accent = remember(face, name) { friendSuggestionAccent(face, name) }
    val reason = row.reason?.let { friendSuggestionReasonText(it) }
    val badgeRoom = suggestionBadgeRoom(rememberAvatarRing(row.suggestion?.avatarRing))
    MeeshyGlass(
        modifier = modifier.fillMaxWidth().padding(horizontal = MeeshySpacing.lg),
        shape = RoundedCornerShape(MeeshyRadius.lg),
        tint = accent,
        tone = MeeshyGlassTone.Theme,
    ) {
        FriendSuggestionBanner(face = face, accent = accent, modifier = Modifier.matchParentSize().alpha(MeeshyOpacity.medium))
        Row(
            modifier = Modifier.fillMaxWidth().padding(start = MeeshySpacing.md, top = MeeshySpacing.xs, bottom = MeeshySpacing.xs),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Row(
                modifier = Modifier
                    .weight(1f)
                    .clickable(
                        enabled = user.id.isNotBlank(),
                        role = Role.Button,
                        onClickLabel = stringResource(R.string.contacts_discover_view_profile),
                        onClick = { actions.onOpenProfile(user.id) },
                    )
                    .padding(vertical = MeeshySpacing.xs),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.md),
            ) {
                MeeshyAvatar(
                    name = name,
                    context = AvatarContext.UserListItem,
                    modifier = Modifier.padding(vertical = badgeRoom).decorative(),
                    containerColor = accent,
                    imageUrl = user.avatar,
                    userId = user.id.ifBlank { null },
                    decorRing = row.suggestion?.avatarRing,
                )
                Column(modifier = Modifier.weight(1f)) {
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.xsPlus),
                    ) {
                        Text(
                            text = name,
                            fontSize = MeeshyFontSize.label,
                            fontWeight = FontWeight.SemiBold,
                            color = MeeshyTheme.tokens.textPrimary,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                            modifier = Modifier.weight(1f, fill = false),
                        )
                        FriendSuggestionCountryFlag(face = face)
                    }
                    Text(
                        text = reason ?: "@${user.username}",
                        fontSize = MeeshyFontSize.small,
                        color = MeeshyTheme.tokens.textSecondary,
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis,
                    )
                    FriendSuggestionLanguageBadges(face = face)
                }
            }
            WriteButton(name = name, accent = accent, enabled = user.id.isNotBlank(), onClick = { actions.onWrite(user.id) })
            ConnectControl(
                action = row.connect,
                userName = name,
                accent = accent,
                onAdd = { actions.onAdd(user.id) },
                onAccept = { actions.onAcceptUser(user.id) },
                onDecline = { actions.onDeclineUser(user.id) },
                onCancel = { actions.onCancelUser(user.id) },
            )
            IconButton(onClick = { actions.onDismissSuggestion(user.id) }) {
                Icon(
                    imageVector = MeeshyIcons.Close,
                    contentDescription = stringResource(R.string.contacts_friends_dismiss_a11y, name),
                    tint = MeeshyTheme.tokens.textSecondary,
                    modifier = Modifier.size(MeeshyIconSize.md),
                )
            }
        }
    }
}

/**
 * Ce qu'il manque aux marges de la ligne pour que les badges d'un avatar à contour tiennent dans son verre, qui découpe
 * (#20532). Nul sans contour.
 */
internal fun suggestionBadgeRoom(design: AvatarRingDesign?): Dp =
    (avatarDecoratedSpill(design, AvatarContext.UserListItem.size.dp) - MeeshySpacing.xs * 2).coerceAtLeast(MeeshySpacing.none)

/** « Écrire » (#21341) : ouvre la conversation directe avec la personne, sans attendre qu'elle soit une amie. */
@Composable
private fun WriteButton(name: String, accent: Color, enabled: Boolean, onClick: () -> Unit) {
    IconButton(onClick = onClick, enabled = enabled) {
        Box(
            modifier = Modifier.size(WRITE_DISC).clip(CircleShape).background(accent.copy(alpha = MeeshyOpacity.light)),
            contentAlignment = Alignment.Center,
        ) {
            Icon(
                imageVector = MeeshyIcons.Chat,
                contentDescription = stringResource(R.string.contacts_friends_write_a11y, name),
                tint = accent,
                modifier = Modifier.size(MeeshyIconSize.md),
            )
        }
    }
}

private val WRITE_DISC = 32.dp

@Composable
private fun FriendsEmpty() {
    Text(
        text = stringResource(R.string.contacts_friends_empty),
        fontSize = MeeshyFontSize.label,
        color = MeeshyTheme.tokens.textSecondary,
        modifier = Modifier.fillMaxWidth().padding(MeeshySpacing.xxxl),
    )
}
