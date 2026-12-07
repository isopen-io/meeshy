package me.meeshy.app.contacts

import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import me.meeshy.sdk.model.FriendRequestUser
import me.meeshy.sdk.model.composer.ComposerLaunch
import me.meeshy.sdk.model.friend.FriendPreviewRelation
import me.meeshy.sdk.model.friend.FriendsListLayout
import me.meeshy.sdk.model.friend.FriendsOrderChoice
import me.meeshy.sdk.model.friend.FriendsOrderHeader
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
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
import me.meeshy.ui.component.people.PeopleListSkeleton
import me.meeshy.ui.component.people.PeopleSearchField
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
    /** L'aperçu d'une personne au long press, dans toutes les listes (vue Amis v2 B1–B2, v3 K1). */
    val onPreview: (subject: PreviewSubject) -> Unit = {},
    /** Le tri choisi au menu « Classer » (vue Amis v3, L1) : l'hôte le garde sur l'appareil. */
    val onOrderChange: (FriendsOrderChoice) -> Unit = {},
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
    var previewing by remember { mutableStateOf<PreviewSubject?>(null) }
    var renamingId by rememberSaveable { mutableStateOf<String?>(null) }
    val renameToasts = remember(contactsViewModel) {
        contactsViewModel.renameFailures.map { FeedbackToastRequest(R.string.contacts_rename_failed, FeedbackKind.Error) }
    }
    val openConversation by rememberUpdatedState(onOpenConversation)
    val order = rememberFriendsOrder()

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
                order = order.stored,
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
                    onPreview = { previewing = it },
                    onOrderChange = order.onChange,
                ),
            )
            // Une demande se répond par son identifiant quand elle est dans mes listes ; sinon (résultat de recherche)
            // par la personne, comme le contrôle de connexion de sa ligne.
            val received = { userId: String -> requests.received.rows.firstOrNull { it.senderId == userId }?.id }
            val sent = { userId: String -> requests.sent.rows.firstOrNull { it.receiverId == userId }?.id }
            FriendPreviewHost(
                friend = previewing?.person,
                relation = previewing?.relation ?: FriendPreviewRelation.FRIEND,
                gestures = FriendPreviewGestures(
                    onOpenProfile = onOpenProfile,
                    onWrite = { writeViewModel.write(it) },
                    onRename = { renamingId = it },
                    onAccept = { id ->
                        val request = received(id)
                        if (request != null) requestsViewModel.accept(request) else discoverViewModel.acceptReceived(id)
                    },
                    onDecline = { id ->
                        val request = received(id)
                        if (request != null) requestsViewModel.decline(request) else discoverViewModel.decline(id)
                    },
                    onCancel = { id ->
                        val request = sent(id)
                        if (request != null) requestsViewModel.cancel(request) else discoverViewModel.cancel(id)
                    },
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
 *
 * Vue Amis v3 (#22741) : la première puce du rail est « Classer » ([order] : le tri gardé sur l'appareil, L1–L4) ; quand
 * la section Amis est seule à l'écran, une seconde rangée la filtre par cercle et par présence (M1) ; la recherche
 * répond d'abord dans mes listes — « À répondre », « Amis », « En attente », sur le nom, le @pseudo et le nom donné —
 * puis dans l'annuaire (M2) ; un appui long sur une ligne de personne ouvre son aperçu (K1).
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
    order: FriendsOrderChoice? = null,
) {
    val sections = FriendsSections.of(requests, discover, friends)
    val searching = discover.isSearchActive
    val rail = rememberSectionRail(sections.railSections, isSearching = searching, openOn = FriendsSections.FRIENDS)
    // Changer de puce rouvre la liste en tête : sans cela, la liste resterait calée sur la ligne gardée (la section
    // quittée) et « Tout » rendrait les premières sections hors de l'écran.
    val listState = rememberLazyListState()
    LaunchedEffect(rail.state.active) { listState.scrollToItem(0) }
    // Tant que l'utilisateur n'a pas fait défiler, la liste reste en tête pendant que ses sections arrivent (#22153) :
    // sinon elle garde l'ancrage de la première ligne arrivée (« En attente ») et s'ouvre sous le titre « Amis ».
    // Toucher l'index alphabétique vaut un défilement de l'utilisateur : une arrivée de lignes ne le ramène plus en tête.
    var railUsed by remember { mutableStateOf(false) }
    KeepListOnTopUntilDragged(listState, released = railUsed)
    var filterKey by rememberSaveable { mutableStateOf<String?>(null) }
    // L'horloge de « Mes amis » : la présence (« En ligne n ») et la dernière activité se relisent à chacun de ses battements.
    val now by rememberClockMillis(active = true)
    val listing = rememberFriendsListing(
        friends = sections.friends,
        stored = order,
        filterKey = filterKey,
        headed = sections.alphabetizesFriends(rail.state, searching),
        isSearching = searching,
        leading = (if (inviteOpen) 2 else 0) + 1,
        nowMillis = now,
    )
    val index = listing.layout
    // Changer de tri ou de filtre rouvre la liste en tête, comme changer de puce.
    LaunchedEffect(listing.choice, listing.filter) { listState.scrollToItem(0) }
    val found = remember(sections, discover.query, searching) { if (searching) sections.matching(discover.query) else null }
    val scope = rememberCoroutineScope()
    Column(modifier = Modifier.fillMaxSize()) {
        SearchAndInviteRow(query = discover.query, onQueryChanged = actions.onQueryChanged, onToggleInvite = actions.onToggleInvite)
        SectionRailRow(
            rail = rail,
            title = { friendsSectionTitle(it) },
            modifier = Modifier.padding(top = MeeshySpacing.xs),
            order = listing.takeIf { sections.friends.isNotEmpty() && !searching },
            onOrderChange = actions.onOrderChange,
        )
        FriendsFilterRow(listing = listing, onSelect = { filterKey = it.key }, modifier = Modifier.padding(top = MeeshySpacing.xs))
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
                    found != null -> {
                        // M2 : mes listes répondent d'abord ; l'annuaire suit, sans redire qui est déjà listé.
                        if (!found.isEmpty) friendsSections(found, { true }, actions, FriendsListLayout.served(found.friends))
                        val listed = found.listedIds
                        val directory = discover.copy(rows = discover.rows.filter { it.user.id !in listed })
                        if (found.isEmpty || directory.rows.isNotEmpty() || discover.isLoading) {
                            resultsSection(
                                directory, actions.onRetry, actions.onAdd, actions.onAcceptUser, actions.onDeclineUser,
                                actions.onCancelUser, actions.onOpenProfile, actions.onPreview,
                            )
                        }
                    }
                    FriendsSections.showsSkeleton(requests, discover, friends, friendsSettled) ->
                        item(key = "friends-skeleton", contentType = "state") { PeopleListSkeleton() }
                    sections.isEmpty -> item(key = "friends-empty", contentType = "state") { FriendsEmpty() }
                    else -> friendsSections(sections, rail.state::shows, actions, index)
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

/** [shows] : la section paraît-elle (la puce du rail, ou toutes pendant une recherche). */
private fun LazyListScope.friendsSections(
    sections: FriendsSections,
    shows: (String) -> Boolean,
    actions: FriendsTabActions,
    layout: FriendsListLayout<FriendRequestUser>,
) {
    if (sections.toAnswer.isNotEmpty() && shows(FriendsSections.TO_ANSWER)) {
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
                onPreview = requestSubject(request.sender, request.senderId, FriendPreviewRelation.RECEIVED)
                    ?.let { subject -> { actions.onPreview(subject) } },
            )
        }
    }
    if (sections.hasFriendsSection && shows(FriendsSections.FRIENDS)) friendsSection(sections, actions, layout)
    if (sections.suggestions.isNotEmpty() && shows(FriendsSections.SUGGESTIONS)) {
        item(key = "friends-title-suggestions", contentType = "title") {
            SectionTitle(friendsSectionTitle(FriendsSections.SUGGESTIONS), sections.suggestions.size)
        }
        items(sections.suggestions, key = { "suggestion-${it.user.id}" }, contentType = { "suggestion" }) { row ->
            SuggestionRow(row = row, actions = actions, modifier = Modifier.animateItem())
        }
    }
}

/**
 * La section « Amis » (#22022) : mes amis, chacun avec ses boutons « écrire » et « photo », puis les demandes que
 * j'ai envoyées sous le sous-titre « En attente » et son compte (`MeeshySectionHeader`), en lignes plates (#22117).
 * Les amis sont ceux que le filtre retient, dans l'ordre du tri ([layout]) ; un groupe ne pose son en-tête — la lettre
 * sous l'alphabet, le cercle sous le tri par cercle — que si la section est seule à l'écran (vue Amis v3, L4).
 */
private fun LazyListScope.friendsSection(
    sections: FriendsSections,
    actions: FriendsTabActions,
    layout: FriendsListLayout<FriendRequestUser>,
) {
    item(key = "friends-title-friends", contentType = "title") {
        SectionTitle(friendsSectionTitle(FriendsSections.FRIENDS), layout.friends.size)
    }
    layout.groups.forEach { group ->
        when (val header = group.header) {
            is FriendsOrderHeader.Letter -> item(key = "friends-letter-${header.letter}", contentType = "letter") {
                AlphabetLetterHeader(letter = header.letter, modifier = Modifier.animateItem())
            }
            is FriendsOrderHeader.Circle -> item(key = "friends-circle-${header.level.wire}", contentType = "circle") {
                SectionTitle(circleGroupTitle(header.level), group.items.size, Modifier.animateItem())
            }
            null -> Unit
        }
        items(group.items, key = { "friend-${it.id}" }, contentType = { "friend" }) { friend -> FriendLine(friend, actions) }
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
            onPreview = requestSubject(request.receiver, request.receiverId, FriendPreviewRelation.SENT)
                ?.let { subject -> { actions.onPreview(subject) } },
        )
    }
}

/** L'aperçu de la personne d'une demande : celle que le serveur décrit, sinon son seul identifiant ; `null` sans lui. */
internal fun requestSubject(user: FriendRequestUser?, userId: String, relation: FriendPreviewRelation): PreviewSubject? {
    if (userId.isBlank()) return null
    return PreviewSubject(user ?: FriendRequestUser(id = userId), relation)
}

/** Un ami de la section « Amis » : sa ligne, ses boutons « écrire » et « photo », son aperçu au long press. */
@Composable
private fun LazyItemScope.FriendLine(friend: FriendRequestUser, actions: FriendsTabActions) {
    FriendRow(
        friend = friend,
        moodEmoji = null,
        onClick = { actions.onOpenProfile(friend.id) },
        modifier = Modifier.animateItem(),
        onPreview = { actions.onPreview(PreviewSubject(friend)) },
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
private fun SectionTitle(text: String, count: Int, modifier: Modifier = Modifier) {
    MeeshySectionHeader(
        title = text,
        count = count,
        modifier = modifier.padding(start = MeeshySpacing.lg, end = MeeshySpacing.lg, top = MeeshySpacing.md),
    )
}

@Composable
private fun FriendsEmpty() {
    Text(
        text = stringResource(R.string.contacts_friends_empty),
        fontSize = MeeshyFontSize.label,
        color = MeeshyTheme.tokens.textSecondary,
        modifier = Modifier.fillMaxWidth().padding(MeeshySpacing.xxxl),
    )
}
