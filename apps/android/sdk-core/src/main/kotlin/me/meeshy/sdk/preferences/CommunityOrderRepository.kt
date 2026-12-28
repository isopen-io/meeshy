package me.meeshy.sdk.preferences

import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import me.meeshy.sdk.model.preferences.communityReorderOf
import me.meeshy.sdk.net.NetworkResult
import me.meeshy.sdk.net.api.CommunityPreferencesApi
import me.meeshy.sdk.net.apiCallUnit
import javax.inject.Inject
import javax.inject.Singleton

/** Ce qu'est devenu un ordre donné par glisser-déposer. */
public sealed interface ReorderOutcome {
    /** La passerelle l'a accepté. */
    public data object Sent : ReorderOutcome

    /** Hors ligne : il est retenu et part avec le prochain ordre ou [CommunityOrderRepository.flushPending]. */
    public data object Queued : ReorderOutcome

    /** La passerelle l'a refusé ; rien n'est retenu. */
    public data class Rejected(val message: String) : ReorderOutcome
}

/**
 * Envoie l'ordre complet des communautés (`POST /user-preferences/communities/reorder`). Hors ligne,
 * le dernier ordre est retenu et part avec le prochain appel ; un refus de la passerelle ne retient rien.
 */
@Singleton
public class CommunityOrderRepository @Inject constructor(
    private val api: CommunityPreferencesApi,
) {
    private val lock = Mutex()
    private var held: List<String>? = null

    public suspend fun reorder(orderedIds: List<String>): ReorderOutcome = send(orderedIds)

    /** Rejoue l'ordre retenu hors ligne ; sans effet quand rien n'est retenu. */
    public suspend fun flushPending(): ReorderOutcome? = lock.withLock { held }?.let { send(it) }

    private suspend fun send(orderedIds: List<String>): ReorderOutcome = lock.withLock {
        if (orderedIds.isEmpty()) return@withLock ReorderOutcome.Sent
        when (val result = apiCallUnit { api.reorder(communityReorderOf(orderedIds)) }) {
            is NetworkResult.Success -> {
                held = null
                ReorderOutcome.Sent
            }
            is NetworkResult.Failure ->
                if (result.error.code == NETWORK_CODE) {
                    held = orderedIds
                    ReorderOutcome.Queued
                } else {
                    held = null
                    ReorderOutcome.Rejected(result.error.message)
                }
        }
    }

    private companion object {
        const val NETWORK_CODE = "NETWORK"
    }
}
