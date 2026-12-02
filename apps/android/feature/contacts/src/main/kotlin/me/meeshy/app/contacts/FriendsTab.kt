package me.meeshy.app.contacts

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
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import me.meeshy.feature.contacts.R
import me.meeshy.ui.component.ConnectionFeedbackHost
import me.meeshy.ui.component.people.ConnectControl
import me.meeshy.ui.component.people.PeopleListSkeleton
import me.meeshy.ui.component.people.PeopleSearchField
import me.meeshy.ui.component.people.PersonAvatar
import me.meeshy.ui.component.people.friendSuggestionReasonText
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
    val onOpenProfile: (userId: String) -> Unit = {},
)

/**
 * La vue Amis (#21317) : les anciens onglets Demandes et Découvrir en UNE liste. Recherche en tête
 * (à partir de deux caractères), puis « À répondre », « Suggestions » et « En attente », chacune
 * masquée quand elle est vide ; l'icône à côté de la recherche ouvre les invitations par e-mail et
 * par SMS. Les demandes viennent de [RequestsViewModel], les suggestions et la recherche de
 * [DiscoverViewModel] : aucun état n'est dupliqué ici.
 */
@Composable
fun FriendsTab(
    onOpenProfile: (String) -> Unit = {},
    requestsViewModel: RequestsViewModel = hiltViewModel(),
    discoverViewModel: DiscoverViewModel = hiltViewModel(),
) {
    val requests by requestsViewModel.state.collectAsStateWithLifecycle()
    val discover by discoverViewModel.state.collectAsStateWithLifecycle()
    val haptics = rememberMeeshyHaptics()
    val context = LocalContext.current
    var inviteOpen by rememberSaveable { mutableStateOf(false) }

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
        FriendsContent(
            requests = requests,
            discover = discover,
            inviteOpen = inviteOpen,
            actions = FriendsTabActions(
                onQueryChanged = discoverViewModel::onQueryChanged,
                onToggleInvite = { inviteOpen = !inviteOpen },
                onEmailChanged = discoverViewModel::onEmailTextChanged,
                onSendEmail = discoverViewModel::sendEmailInvitation,
                onPhoneChanged = discoverViewModel::onPhoneTextChanged,
                onSendSms = { if (!sendSmsInvite(context, discover.phoneText)) discoverViewModel.onSmsUnavailable() },
                onRefresh = {
                    requestsViewModel.load()
                    discoverViewModel.refresh()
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
                onOpenProfile = onOpenProfile,
            ),
        )
        ConnectionFeedbackHost(feedback = requestsViewModel.feedback)
        ConnectionFeedbackHost(feedback = discoverViewModel.connectionFeedback)
    }
}

/** La projection pure de la vue : recherche, invitations à la demande, puis les résultats ou les trois sections. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun FriendsContent(
    requests: RequestsUiState,
    discover: DiscoverUiState,
    inviteOpen: Boolean,
    actions: FriendsTabActions,
) {
    val sections = FriendsSections.of(requests, discover)
    PullToRefreshBox(
        isRefreshing = discover.isRefreshing,
        onRefresh = actions.onRefresh,
        modifier = Modifier.fillMaxSize(),
    ) {
        LazyColumn(
            modifier = Modifier.fillMaxSize(),
            contentPadding = PaddingValues(top = MeeshySpacing.sm, bottom = MeeshySpacing.xxxl),
            verticalArrangement = Arrangement.spacedBy(MeeshySpacing.md),
        ) {
            item(key = "friends-search", contentType = "search") {
                SearchAndInviteRow(query = discover.query, onQueryChanged = actions.onQueryChanged, onToggleInvite = actions.onToggleInvite)
            }
            if (inviteOpen) {
                item(key = "friends-invite-email", contentType = "invite") {
                    EmailInviteCard(discover.emailText, discover.isSendingInvite, actions.onEmailChanged, actions.onSendEmail)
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
                FriendsSections.showsSkeleton(requests, discover) ->
                    item(key = "friends-skeleton", contentType = "state") { PeopleListSkeleton() }
                sections.isEmpty -> item(key = "friends-empty", contentType = "state") { FriendsEmpty() }
                else -> friendsSections(sections, actions)
            }
        }
    }
}

private fun LazyListScope.friendsSections(sections: FriendsSections, actions: FriendsTabActions) {
    if (sections.toAnswer.isNotEmpty()) {
        item(key = "friends-title-to-answer", contentType = "title") {
            SectionTitle(stringResource(R.string.contacts_friends_section_to_answer))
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
    if (sections.suggestions.isNotEmpty()) {
        item(key = "friends-title-suggestions", contentType = "title") {
            SectionTitle(stringResource(R.string.contacts_discover_suggestions_title))
        }
        items(sections.suggestions, key = { "suggestion-${it.user.id}" }, contentType = { "suggestion" }) { row ->
            SuggestionRow(row = row, actions = actions, modifier = Modifier.animateItem())
        }
    }
    if (sections.pending.isNotEmpty()) {
        item(key = "friends-title-pending", contentType = "title") {
            SectionTitle(stringResource(R.string.contacts_discover_pending))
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
}

@Composable
private fun SearchAndInviteRow(query: String, onQueryChanged: (String) -> Unit, onToggleInvite: () -> Unit) {
    Row(
        modifier = Modifier.fillMaxWidth().padding(start = MeeshySpacing.lg, end = MeeshySpacing.sm),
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

@Composable
private fun SectionTitle(text: String) {
    Text(
        text = text,
        fontSize = MeeshyFontSize.label,
        fontWeight = FontWeight.SemiBold,
        color = MeeshyTheme.tokens.textSecondary,
        modifier = Modifier.padding(horizontal = MeeshySpacing.lg).semantics { heading() },
    )
}

/** Une personne proposée : avatar, nom, la raison principale de la suggestion, le contrôle de connexion et « écarter ». */
@Composable
private fun SuggestionRow(row: DiscoverRow, actions: FriendsTabActions, modifier: Modifier = Modifier) {
    val user = row.user
    val name = user.displayName?.takeIf { it.isNotBlank() } ?: user.username.ifBlank { "?" }
    val reason = row.reason?.let { friendSuggestionReasonText(it) }
    Row(
        modifier = modifier.fillMaxWidth().padding(start = MeeshySpacing.lg, end = MeeshySpacing.sm),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.sm),
    ) {
        Row(
            modifier = Modifier
                .weight(1f)
                .clickable(
                    enabled = user.id.isNotBlank(),
                    role = Role.Button,
                    onClickLabel = stringResource(R.string.contacts_discover_view_profile),
                    onClick = { actions.onOpenProfile(user.id) },
                ),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.mdPlus),
        ) {
            PersonAvatar(name = name, imageUrl = user.avatar, userId = user.id.ifBlank { null })
            Column(modifier = Modifier.weight(1f)) {
                Text(
                    text = name,
                    fontSize = MeeshyFontSize.label,
                    fontWeight = FontWeight.SemiBold,
                    color = MeeshyTheme.tokens.textPrimary,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
                Text(
                    text = reason ?: "@${user.username}",
                    fontSize = MeeshyFontSize.caption,
                    color = MeeshyTheme.tokens.textMuted,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
        }
        ConnectControl(
            action = row.connect,
            userName = name,
            accent = MeeshyPalette.Indigo500,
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
                modifier = Modifier.size(16.dp),
            )
        }
    }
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
