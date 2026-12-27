package me.meeshy.sdk.user

import java.util.concurrent.ConcurrentHashMap
import kotlinx.coroutines.CompletableDeferred
import me.meeshy.sdk.model.PublicProfile
import me.meeshy.sdk.model.UserStats
import me.meeshy.sdk.net.NetworkResult

/**
 * Les compteurs d'une personne tels que sa fiche vient de les servir (`expand=stats`, #26653) : l'onglet Publications ouvert
 * avec elle les lit ici au lieu de redemander `GET /users/:id/stats`. Une lecture de fiche en vol se rejoint ; au-delà
 * d'une minute, ou pour un autre lecteur, rien n'est servi d'ici et la route répond.
 */
internal class ServedStats(private val viewer: () -> String?, private val nowMillis: () -> Long) {

    private data class Served(val viewerId: String?, val userId: String, val stats: UserStats, val atMillis: Long)

    private val inFlight = ConcurrentHashMap<String, CompletableDeferred<UserStats?>>()

    @Volatile
    private var last: Served? = null

    /** Lit une fiche avec ses compteurs, et les garde pour qui les demande juste après. */
    suspend fun carriedBy(handle: String, read: suspend () -> NetworkResult<PublicProfile>): NetworkResult<PublicProfile> {
        val viewerId = viewer()
        val carried = CompletableDeferred<UserStats?>()
        inFlight[handle] = carried
        try {
            val result = read()
            val profile = (result as? NetworkResult.Success)?.data
            profile?.stats?.let { last = Served(viewerId, profile.user.id, it, nowMillis()) }
            carried.complete(profile?.stats)
            return result
        } finally {
            carried.complete(null)
            inFlight.remove(handle, carried)
        }
    }

    suspend fun of(userId: String): UserStats? {
        inFlight[userId]?.await()?.let { return it }
        return last
            ?.takeIf { it.userId == userId && it.viewerId == viewer() && nowMillis() - it.atMillis in 0 until WINDOW_MILLIS }
            ?.stats
    }

    private companion object {
        const val WINDOW_MILLIS = 60_000L
    }
}
