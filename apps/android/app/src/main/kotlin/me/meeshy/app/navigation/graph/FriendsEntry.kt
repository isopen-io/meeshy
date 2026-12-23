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
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.flatMapLatest
import kotlinx.coroutines.flow.flow
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.onStart
import kotlinx.coroutines.flow.stateIn
import me.meeshy.app.contacts.circles.LocationMapDialog
import me.meeshy.app.conversations.ConversationListFriendsEntry
import me.meeshy.app.conversations.FriendSuggestionStripActions
import me.meeshy.app.conversations.FriendSuggestionStripBand
import me.meeshy.app.conversations.FriendSuggestionStripViewModel
import me.meeshy.app.navigation.Routes
import me.meeshy.app.navigation.pushFrom
import me.meeshy.sdk.cache.valueOrNull
import me.meeshy.sdk.engagement.EngagementProgressRepository
import me.meeshy.sdk.friend.FriendshipCache
import me.meeshy.sdk.friend.SuggestionsRepository
import me.meeshy.sdk.game.GameDevicePrefsStore
import me.meeshy.sdk.model.game.FriendsAttention
import me.meeshy.sdk.model.relation.CircleAttention
import me.meeshy.sdk.net.NetworkResult
import me.meeshy.sdk.notification.NotificationRepository
import me.meeshy.sdk.relation.CirclesGateway
import me.meeshy.sdk.model.relation.UnifiedMapEntry
import me.meeshy.sdk.model.game.GameDuoBlock

/** Ce que le cache d'amitié dit des demandes : les reçues en attente, le cran que chacune vise, et celles que j'ai envoyées. */
private data class FriendRequestsHeld(val received: Int, val levels: List<String?>, val sentTo: Set<String>)

/**
 * Le bouton Amis des en-têtes Chats et Feed (#21316, #21604, #22737) : ce qui attend dans la vue Amis.
 * Les demandes d'amis REÇUES et le cran qu'elles visent viennent du cache d'amitié partagé ; le duo vient du bloc `game`
 * du cache de la progression (cache d'abord, jamais lu sous « Jeu masqué ») ; les liens éligibles, du cache des cercles
 * puis d'une relecture ; les nouveaux amis suggérés, du cache des suggestions ; la promotion en Connaissance, des notifications non lues en cache. Les lois sont
 * [FriendsAttention] et [CircleAttention].
 */
@OptIn(ExperimentalCoroutinesApi::class)
@HiltViewModel
class FriendsEntryViewModel @Inject constructor(
    friendshipCache: FriendshipCache,
    engagement: EngagementProgressRepository,
    gamePrefs: GameDevicePrefsStore,
    circles: CirclesGateway,
    notifications: NotificationRepository,
    suggestions: SuggestionsRepository,
) : ViewModel() {
    private fun heldBy(cache: FriendshipCache) = FriendRequestsHeld(
        received = cache.pendingReceivedCount,
        levels = cache.currentReceivedPendingLevels,
        sentTo = cache.currentSentPendingReceiverIds,
    )

    private val requests = friendshipCache.version.map { heldBy(friendshipCache) }.distinctUntilChanged()

    private val links = flow {
        emit(circles.cachedLinks().orEmpty())
        (circles.refreshLinks() as? NetworkResult.Success)?.let { emit(it.data) }
    }
        .onStart { emit(emptyList()) }
        .distinctUntilChanged()

    private val unreadAcquaintance = notifications.notificationsStream()
        .map { CircleAttention.hasUnreadAcquaintance(it.valueOrNull.orEmpty()) }
        .onStart { emit(false) }
        .distinctUntilChanged()

    /** Les personnes proposées depuis la dernière ouverture de la vue Amis, cache d'abord (#26118). */
    private val newSuggestions = suggestions.newSuggestionCount().onStart { emit(0) }.distinctUntilChanged()

    /** Le duo servi, `null` sous « Jeu masqué » : les demandes se peignent sans attendre la progression. */
    private val shownDuo = gamePrefs.prefs
        .map { it.hidden }
        .distinctUntilChanged()
        .flatMapLatest { hidden ->
            if (hidden) flowOf<GameDuoBlock?>(null) else engagement.progress().map { it.valueOrNull?.game?.duo }
        }
        .onStart { emit(null) }

    val attention: StateFlow<FriendsAttention> =
        combine(requests, shownDuo, links, unreadAcquaintance, newSuggestions) { held, duo, known, promoted, suggested ->
            FriendsAttention.of(held.received, duo, gameHidden = false).copy(
                circles = CircleAttention.signals(
                    requested = CircleAttention.requestedLevels(held.levels),
                    links = known,
                    awaiting = held.sentTo,
                    unreadAcquaintance = promoted,
                ),
                newSuggestions = suggested,
            )
        }
            .distinctUntilChanged()
            .stateIn(
                viewModelScope,
                SharingStarted.Eagerly,
                heldBy(friendshipCache).let { now ->
                    FriendsAttention.of(now.received, duo = null, gameHidden = false).copy(
                        circles = CircleAttention.signals(CircleAttention.requestedLevels(now.levels), emptyList(), now.sentTo, unreadAcquaintance = false),
                    )
                },
            )
}

/** Où mène le bouton Amis : l'écran des contacts ouvert sur la vue Amis (la route « Découvrir », toujours servie). */
internal const val FRIENDS_VIEW_ROUTE: String = Routes.CONTACTS_DISCOVER

/** Ce que porte un bouton Amis : demandes reçues, invitation en duo, cercles qui m'attendent. */
@Composable
internal fun friendsAttentionBadge(): FriendsAttention {
    val friendsEntry: FriendsEntryViewModel = hiltViewModel()
    val attention by friendsEntry.attention.collectAsStateWithLifecycle()
    return attention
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
    val attention = friendsAttentionBadge()
    val stripViewModel: FriendSuggestionStripViewModel = hiltViewModel()
    val strip by stripViewModel.state.collectAsStateWithLifecycle()
    var friendsMapOpen by rememberSaveable { mutableStateOf(false) }
    if (friendsMapOpen) {
        LocationMapDialog(focusUserId = null, displayName = null, onClose = { friendsMapOpen = false }, entry = UnifiedMapEntry.Chats)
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
        attention = attention,
        onOpenMap = { friendsMapOpen = true },
        onOpenFriends = openFriends,
        onNewcomer = stripViewModel::start,
        suggestionBand = if (cards.isEmpty()) null else band,
    )
}
