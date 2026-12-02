package me.meeshy.app.navigation.graph

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import androidx.navigation.NavBackStackEntry
import androidx.navigation.NavHostController
import dagger.hilt.android.lifecycle.HiltViewModel
import javax.inject.Inject
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.stateIn
import me.meeshy.app.contacts.circles.LocationMapDialog
import me.meeshy.app.conversations.ConversationListFriendsEntry
import me.meeshy.app.conversations.FriendSuggestionStripActions
import me.meeshy.app.conversations.FriendSuggestionStripBand
import me.meeshy.app.conversations.FriendSuggestionStripViewModel
import me.meeshy.app.navigation.Routes
import me.meeshy.app.navigation.pushFrom
import me.meeshy.sdk.friend.FriendshipCache

/**
 * La pastille du bouton Amis des en-têtes Chats et Feed (#21316) : le nombre de demandes d'amis
 * REÇUES en attente, lu du cache d'amitié partagé. Elle vivait sur le barreau « Découvrir » de
 * l'échelle, qui a quitté le menu flottant.
 */
@HiltViewModel
class FriendsEntryViewModel @Inject constructor(
    friendshipCache: FriendshipCache,
) : ViewModel() {
    val pendingReceived: StateFlow<Int> = friendshipCache.version
        .map { friendshipCache.pendingReceivedCount }
        .stateIn(viewModelScope, SharingStarted.Eagerly, friendshipCache.pendingReceivedCount)
}

/** Où mène le bouton Amis : l'écran des contacts ouvert sur la vue Amis (la route « Découvrir », toujours servie). */
internal const val FRIENDS_VIEW_ROUTE: String = Routes.CONTACTS_DISCOVER

/** Le nombre de demandes reçues en attente, pour la pastille d'un bouton Amis. */
@Composable
internal fun pendingFriendRequestsBadge(): Int {
    val friendsEntry: FriendsEntryViewModel = hiltViewModel()
    val pending by friendsEntry.pendingReceived.collectAsStateWithLifecycle()
    return pending
}

/**
 * Ce que la liste de conversations branche pour les amis (#21316) : la pastille, la carte des amis
 * (plein écran, par-dessus la liste), la vue Amis, et la bande de suggestions du nouvel arrivant.
 */
@Composable
internal fun conversationListFriendsEntry(
    navController: NavHostController,
    entry: NavBackStackEntry,
    openProfile: (String) -> Unit,
): ConversationListFriendsEntry {
    val pending = pendingFriendRequestsBadge()
    val stripViewModel: FriendSuggestionStripViewModel = hiltViewModel()
    val strip by stripViewModel.state.collectAsStateWithLifecycle()
    var friendsMapOpen by rememberSaveable { mutableStateOf(false) }
    if (friendsMapOpen) {
        LocationMapDialog(focusUserId = null, displayName = null, onClose = { friendsMapOpen = false })
    }
    val openFriends = { navController.pushFrom(entry, FRIENDS_VIEW_ROUTE) }
    val cards = strip.cards
    val band: @Composable () -> Unit = {
        FriendSuggestionStripBand(
            cards = cards,
            actions = FriendSuggestionStripActions(
                onAdd = stripViewModel::add,
                onCancel = stripViewModel::cancel,
                onDismiss = stripViewModel::dismiss,
                onOpenProfile = openProfile,
                onSeeAll = openFriends,
            ),
        )
    }
    return ConversationListFriendsEntry(
        pendingRequests = pending,
        onOpenMap = { friendsMapOpen = true },
        onOpenFriends = openFriends,
        onNewcomer = stripViewModel::start,
        suggestionBand = if (cards.isEmpty()) null else band,
    )
}
