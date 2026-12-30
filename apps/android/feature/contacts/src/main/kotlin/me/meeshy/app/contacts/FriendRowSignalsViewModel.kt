package me.meeshy.app.contacts

import androidx.compose.runtime.compositionLocalOf
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import dagger.hilt.android.lifecycle.HiltViewModel
import java.time.LocalDate
import javax.inject.Inject
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch
import me.meeshy.sdk.conversation.ConversationRepository
import me.meeshy.sdk.engagement.ConversationEngagementStore
import me.meeshy.sdk.lock.ConversationLockStore
import me.meeshy.sdk.lock.nameChanges
import me.meeshy.sdk.lock.unprotected
import me.meeshy.sdk.model.ApiConversation
import me.meeshy.sdk.model.ConversationEngagementSnapshot
import me.meeshy.sdk.model.friend.FriendRowSignals
import me.meeshy.sdk.model.friend.FriendStreaks
import me.meeshy.sdk.model.relation.RelationLevel
import me.meeshy.sdk.model.relation.RelationLink
import me.meeshy.sdk.net.NetworkResult
import me.meeshy.sdk.relation.CirclesGateway
import me.meeshy.sdk.session.SessionRepository

/** Les signaux de la liste d'amis, fournis par l'onglet ; absents (aperçu, test) : des lignes sans pastille ni flamme. */
internal val LocalFriendRowSignals = compositionLocalOf { FriendRowSignals.None }

/** Ce qui nourrit les signaux — isolé pour que les tests le pilotent à la main. */
internal class FriendRowSignalSources(
    val cachedLinks: suspend () -> List<RelationLink>?,
    val refreshedLinks: suspend () -> List<RelationLink>?,
    val conversations: Flow<List<ApiConversation>>,
    val held: Flow<Map<String, ConversationEngagementSnapshot>>,
    val locks: ConversationLockStore,
    val readerId: () -> String?,
    val today: () -> String,
)

/**
 * LES SIGNAUX DE LA LIGNE D'AMI (vue Amis v2, A1 et A4) : le niveau de cercle de chaque ami (le cache des liens d'abord,
 * puis `GET /relations` une fois) et la flamme de notre conversation directe (le cache des conversations et ce que le
 * socket a poussé au magasin d'engagement). UNE lecture pour toute la liste : aucune requête par ligne. Un chat à code n'y
 * dit rien (#26785) : sa série trahirait qu'on y écrit chaque jour.
 */
@HiltViewModel
class FriendRowSignalsViewModel internal constructor(private val sources: FriendRowSignalSources) : ViewModel() {

    @Inject
    constructor(
        circles: CirclesGateway,
        conversations: ConversationRepository,
        engagement: ConversationEngagementStore,
        session: SessionRepository,
        locks: ConversationLockStore,
    ) : this(
        FriendRowSignalSources(
            cachedLinks = { circles.cachedLinks() },
            refreshedLinks = { (circles.refreshLinks() as? NetworkResult.Success)?.data },
            conversations = conversations.cachedConversations(),
            held = engagement.snapshots,
            locks = locks,
            readerId = { session.currentUserId },
            today = { ConversationEngagementSnapshot.dayString(LocalDate.now()) },
        ),
    )

    private val levels = MutableStateFlow<Map<String, RelationLevel>>(emptyMap())

    val signals: StateFlow<FriendRowSignals> =
        combine(levels, sources.conversations, sources.held, sources.locks.nameChanges) { byUser, conversations, held, _ ->
            FriendRowSignals(
                levels = byUser,
                streaks = FriendStreaks.byFriend(sources.locks.unprotected(conversations), sources.readerId(), sources.today(), held),
            )
        }.stateIn(viewModelScope, SharingStarted.WhileSubscribed(STOP_TIMEOUT_MILLIS), FriendRowSignals.None)

    init {
        viewModelScope.launch {
            sources.cachedLinks()?.let { levels.value = FriendRowSignals.levelsOf(it) }
            sources.refreshedLinks()?.let { levels.value = FriendRowSignals.levelsOf(it) }
        }
    }

    private companion object {
        const val STOP_TIMEOUT_MILLIS = 5_000L
    }
}
