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
import java.time.LocalDate
import javax.inject.Inject
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.flatMapLatest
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
import me.meeshy.sdk.conversation.ConversationRepository
import me.meeshy.sdk.engagement.ConversationEngagementStore
import me.meeshy.sdk.engagement.EngagementProgressRepository
import me.meeshy.sdk.friend.FriendshipCache
import me.meeshy.sdk.game.GameDevicePrefsStore
import me.meeshy.sdk.model.ConversationEngagementSnapshot
import me.meeshy.sdk.model.friend.FriendStreaks
import me.meeshy.sdk.model.game.FriendsAttention
import me.meeshy.sdk.model.relation.UnifiedMapEntry
import me.meeshy.sdk.model.game.GameDuoBlock
import me.meeshy.sdk.session.SessionRepository

/**
 * La pastille du bouton Amis des en-têtes Chats et Feed (#21316, #21604) : ce qui attend dans la vue Amis.
 * Les demandes d'amis REÇUES viennent du cache d'amitié partagé (une montée de cercle proposée y compte, D1) ; le duo
 * vient du bloc `game` du cache de la progression (cache d'abord, jamais lu sous « Jeu masqué ») ; la flamme d'amitié à
 * tenir, des conversations directes en cache (D2). La loi est [FriendsAttention].
 */
@OptIn(ExperimentalCoroutinesApi::class)
@HiltViewModel
class FriendsEntryViewModel @Inject constructor(
    friendshipCache: FriendshipCache,
    engagement: EngagementProgressRepository,
    gamePrefs: GameDevicePrefsStore,
    conversations: ConversationRepository,
    engagementStore: ConversationEngagementStore,
    session: SessionRepository,
) : ViewModel() {
    private val pendingReceived = friendshipCache.version.map { friendshipCache.pendingReceivedCount }

    /**
     * Une flamme d'amitié à tenir aujourd'hui (vue Amis v2, D2) : lue du cache des conversations directes et de ce que
     * le socket a poussé au magasin d'engagement, pour mes seuls amis ([FriendStreaks]). Aucune requête.
     */
    private val streakDue = combine(
        friendshipCache.version,
        conversations.cachedConversations(),
        engagementStore.snapshots,
    ) { _, cached, held ->
        val today = ConversationEngagementSnapshot.dayString(LocalDate.now())
        val byFriend = FriendStreaks.byFriend(cached, session.currentUserId, today, held)
        FriendStreaks.anyDueToday(byFriend, friendshipCache.currentFriendIds, today)
    }
        .onStart { emit(false) }
        .distinctUntilChanged()

    /** Le duo servi, `null` sous « Jeu masqué » : les demandes se peignent sans attendre la progression. */
    private val shownDuo = gamePrefs.prefs
        .map { it.hidden }
        .distinctUntilChanged()
        .flatMapLatest { hidden ->
            if (hidden) flowOf<GameDuoBlock?>(null) else engagement.progress().map { it.valueOrNull?.game?.duo }
        }
        .onStart { emit(null) }

    val attention: StateFlow<FriendsAttention> =
        combine(pendingReceived, shownDuo, streakDue) { pending, duo, due ->
            FriendsAttention.of(pending, duo, gameHidden = false).copy(streakDue = due)
        }
            .distinctUntilChanged()
            .stateIn(
                viewModelScope,
                SharingStarted.Eagerly,
                FriendsAttention.of(friendshipCache.pendingReceivedCount, duo = null, gameHidden = false),
            )
}

/** Où mène le bouton Amis : l'écran des contacts ouvert sur la vue Amis (la route « Découvrir », toujours servie). */
internal const val FRIENDS_VIEW_ROUTE: String = Routes.CONTACTS_DISCOVER

/** Ce que porte la pastille d'un bouton Amis : demandes reçues, invitation en duo, duo à jouer. */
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
