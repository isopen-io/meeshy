package me.meeshy.sdk.friend

import javax.inject.Inject
import javax.inject.Singleton
import me.meeshy.sdk.model.FriendRequestUser
import me.meeshy.sdk.net.NetworkResult
import me.meeshy.sdk.session.SessionRepository

/** Les amis que l'onglet Contact du panneau d'ajout propose de partager (#26246). */
interface ComposerFriendsSource {
    /** Un invité n'a pas d'amis : ni puce « Amis », ni cercles. */
    val offered: Boolean

    /** `null` : jamais synchronisé. */
    suspend fun cached(): List<FriendRequestUser>?

    suspend fun refresh(): NetworkResult<List<FriendRequestUser>>
}

/** Les contacts acceptés du compte connecté, par la source que lit déjà l'annuaire. */
@Singleton
class SessionComposerFriends @Inject constructor(
    private val accepted: AcceptedContactsSource,
    private val session: SessionRepository,
) : ComposerFriendsSource {
    override val offered: Boolean get() = session.currentUser.value?.let { it.isAnonymous != true } == true

    override suspend fun cached(): List<FriendRequestUser>? = accepted.cached()

    override suspend fun refresh(): NetworkResult<List<FriendRequestUser>> = accepted.refresh()
}
