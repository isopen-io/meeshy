package me.meeshy.sdk.friend

import dagger.Binds
import dagger.Module
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import dagger.multibindings.IntoSet
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import me.meeshy.core.common.DefaultDispatcher
import me.meeshy.sdk.cache.CacheClock
import me.meeshy.sdk.model.FriendRequest
import me.meeshy.sdk.model.FriendRequestPage
import me.meeshy.sdk.model.friend.BlockedUser
import me.meeshy.sdk.model.net.SharedRead
import me.meeshy.sdk.model.socket.SocketEventNames
import me.meeshy.sdk.net.NetworkResult
import me.meeshy.sdk.session.SessionRepository
import me.meeshy.sdk.socket.RealtimeBinding
import me.meeshy.sdk.socket.SocketEventRouter
import me.meeshy.sdk.socket.SocketInboundRoute
import me.meeshy.sdk.socket.SocketManager
import java.util.concurrent.atomic.AtomicBoolean
import javax.inject.Inject
import javax.inject.Singleton

/**
 * Mes amis, mes demandes en attente et mes blocages, lus UNE fois pour tous les écrans qui les demandent dans la même
 * demi-minute (#26653) : l'ouverture de session, la liste des contacts, les demandes et les cercles montrent la même chose.
 * Ce qui est gardé tombe à chaque geste du compte, à chaque événement qui déplace le lien ([PeopleReadsBinding]) et au
 * changement de compte ; un échec n'est jamais partagé.
 */
@Singleton
class PeopleReads internal constructor(viewer: () -> String?, now: () -> Long, freshForMillis: Long = FRESH_FOR_MILLIS) {
    @Inject
    constructor(session: SessionRepository, clock: CacheClock) : this({ session.currentUserId }, clock::nowMillis)

    private val accepted = SharedRead<List<FriendRequest>>(freshForMillis, now, viewer)
    private val pending = SharedRead<FriendRequestPage>(freshForMillis, now, viewer)
    private val blocked = SharedRead<List<BlockedUser>>(freshForMillis, now, viewer)

    internal suspend fun accepted(read: suspend () -> NetworkResult<List<FriendRequest>>) = accepted.share(read)

    internal suspend fun pending(read: suspend () -> NetworkResult<FriendRequestPage>) = pending.share(read)

    internal suspend fun blocked(read: suspend () -> NetworkResult<List<BlockedUser>>) = blocked.share(read)

    internal fun forgetFriends() {
        accepted.invalidate()
        pending.invalidate()
    }

    internal fun forgetBlocks() = blocked.invalidate()

    /** Bloquer retire aussi le lien et les demandes : les deux familles se relisent. */
    internal fun forgetAll() {
        forgetFriends()
        forgetBlocks()
    }

    private suspend fun <T : Any> SharedRead<T>.share(read: suspend () -> NetworkResult<T>): NetworkResult<T> {
        var failure: NetworkResult.Failure? = null
        val served = get {
            when (val result = read()) {
                is NetworkResult.Success -> result.data
                is NetworkResult.Failure -> null.also { failure = result }
            }
        }
        return served?.let { NetworkResult.Success(it) } ?: failure ?: read()
    }

    internal companion object {
        const val FRESH_FOR_MILLIS = 30_000L

        /** Rien n'est gardé : seules deux demandes simultanées partagent leur lecture. */
        fun unshared() = PeopleReads(viewer = { null }, now = { 0L }, freshForMillis = 0L)
    }
}

/** Ce qui déplace un lien ou un blocage ailleurs que sur cet écran fait tomber les lectures gardées, avant tout décodage. */
@Singleton
class PeopleReadsBinding @Inject constructor(
    private val reads: PeopleReads,
    private val router: SocketEventRouter,
    private val sockets: SocketManager,
    @DefaultDispatcher dispatcher: CoroutineDispatcher,
) : RealtimeBinding {
    private val installed = AtomicBoolean(false)
    private val scope = CoroutineScope(SupervisorJob() + dispatcher)
    private var reconnections: Job? = null

    override fun attach() {
        if (installed.compareAndSet(false, true)) router.install(routes())
        reconnections?.cancel()
        // Une coupure a pu taire n'importe lequel de ces événements : personne ne les rejoue.
        reconnections = scope.launch { sockets.didReconnect.collect { reads.forgetAll() } }
    }

    override fun detach() {
        installed.set(false)
        reconnections?.cancel()
        reconnections = null
    }

    internal fun routes(): List<SocketInboundRoute> =
        FRIEND_EVENTS.map { event -> SocketInboundRoute.raw(event, arrival = { reads.forgetFriends() }) {} } +
            BLOCK_EVENTS.map { event -> SocketInboundRoute.raw(event, arrival = { reads.forgetAll() }) {} } +
            SocketInboundRoute.raw(
                SocketEventNames.NOTIFICATION_NEW,
                arrival = { raw -> if (raw.optString("type") in FRIEND_NOTIFICATIONS) reads.forgetFriends() },
            ) {}

    private companion object {
        val FRIEND_EVENTS = listOf(
            SocketEventNames.FRIEND_REQUEST_CANCELLED,
            SocketEventNames.FRIEND_REQUEST_REJECTED,
            SocketEventNames.RELATION_LEVEL_RAISED,
            SocketEventNames.RELATION_LEVEL_LOWERED,
        )
        val BLOCK_EVENTS = listOf(SocketEventNames.USER_BLOCKED_BY_ME, SocketEventNames.USER_UNBLOCKED_BY_ME)
        val FRIEND_NOTIFICATIONS = setOf(
            "friend_request", "contact_request", "FRIEND_REQUEST", "friend_accepted", "contact_accepted", "FRIEND_ACCEPTED",
        )
    }
}

@Module
@InstallIn(SingletonComponent::class)
internal interface PeopleReadsModule {
    @Binds
    @IntoSet
    fun bindRealtime(binding: PeopleReadsBinding): RealtimeBinding
}
