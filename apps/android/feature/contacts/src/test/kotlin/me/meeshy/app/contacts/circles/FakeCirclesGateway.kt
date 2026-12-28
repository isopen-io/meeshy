package me.meeshy.app.contacts.circles

import kotlinx.coroutines.flow.MutableSharedFlow
import me.meeshy.sdk.model.FriendRequest
import me.meeshy.sdk.model.FriendRequestDirection
import me.meeshy.sdk.model.FriendRequestPage
import me.meeshy.sdk.model.relation.CirclePerson
import me.meeshy.sdk.model.relation.RelationLevel
import me.meeshy.sdk.model.relation.RelationLink
import me.meeshy.sdk.model.relation.RelationProgress
import me.meeshy.sdk.model.relation.RelationRaiseGate
import me.meeshy.sdk.model.relation.RelationRitualConsents
import me.meeshy.sdk.model.relation.RelationRitualPhase
import me.meeshy.sdk.model.relation.RelationRitualStep
import me.meeshy.sdk.model.relation.RelationsConfig
import me.meeshy.sdk.net.ApiError
import me.meeshy.sdk.net.NetworkResult
import me.meeshy.sdk.relation.CirclesGateway

/** Un double du port des cercles : réponses réglées par test, appels comptés. */
internal class FakeCirclesGateway(
    var cached: List<RelationLink>? = null,
    var served: NetworkResult<List<RelationLink>> = NetworkResult.Success(emptyList()),
    var received: List<FriendRequest> = emptyList(),
    var sent: List<FriendRequest> = emptyList(),
    var known: Map<String, CirclePerson> = emptyMap(),
    var raiseCmid: String? = "cmid-raise",
    var respondCmid: String? = "cmid-respond",
    var cancelSucceeds: Boolean = true,
) : CirclesGateway {

    val raises = mutableListOf<Pair<String, RelationLevel>>()
    val responses = mutableListOf<Pair<String, Boolean>>()
    val ritualCalls = mutableListOf<Triple<RelationRitualPhase, String?, RelationRitualConsents?>>()
    val ritualReplies = ArrayDeque<NetworkResult<RelationRitualStep>>()
    var refreshCount = 0

    /** Les lectures de demandes parties à la passerelle, dans l'ordre. */
    val requestReads = mutableListOf<FriendRequestDirection>()

    /** Les lectures de demandes que la passerelle ne rend pas. */
    var unreadable: Set<FriendRequestDirection> = emptySet()

    /** Ce qui se passe à l'écran pendant qu'une lecture de demandes voyage : sa réponse est déjà arrêtée. */
    var duringRequestRead: () -> Unit = {}

    override val exhausted = MutableSharedFlow<String>(extraBufferCapacity = 8)

    override suspend fun cachedLinks(): List<RelationLink>? = cached

    override suspend fun refreshLinks(): NetworkResult<List<RelationLink>> {
        refreshCount++
        return served
    }

    override suspend fun config(): RelationsConfig? = null

    override suspend fun pendingRequests(direction: FriendRequestDirection): List<FriendRequest>? {
        requestReads += direction
        if (direction in unreadable) return null
        return if (direction == FriendRequestDirection.Received) received else sent
    }

    /** Une page commune aux deux sens, la demande la plus récente d'abord, coupée à cent comme sur la passerelle. */
    override suspend fun pendingBothWays(): FriendRequestPage? {
        requestReads += FriendRequestDirection.Any
        val waiting = (received + sent).sortedByDescending { it.createdAt.orEmpty() }
        duringRequestRead()
        if (FriendRequestDirection.Any in unreadable) return null
        val hasMore = waiting.size > SHARED_PAGE
        return FriendRequestPage(waiting.take(SHARED_PAGE), nextCursor = "suite".takeIf { hasMore }, hasMore = hasMore)
    }

    override suspend fun enqueueRaise(userId: String, target: RelationLevel): String? {
        raises += userId to target
        return raiseCmid
    }

    override suspend fun enqueueRespond(request: FriendRequest, accept: Boolean): String? {
        responses += request.id to accept
        return respondCmid
    }

    override suspend fun cancel(request: FriendRequest): Boolean = cancelSucceeds

    override suspend fun ritual(
        userId: String,
        phase: RelationRitualPhase,
        token: String?,
        consents: RelationRitualConsents?,
    ): NetworkResult<RelationRitualStep> {
        ritualCalls += Triple(phase, token, consents)
        return ritualReplies.removeFirstOrNull() ?: NetworkResult.Success(RelationRitualStep())
    }

    override suspend fun people(ids: List<String>): Map<String, CirclePerson> = known.filterKeys { it in ids }

    override suspend fun lower(userId: String, level: RelationLevel): NetworkResult<RelationLink> =
        NetworkResult.Success(link(userId, level))

    override suspend fun raiseGate(userId: String): RelationRaiseGate? = null

    private companion object {
        const val SHARED_PAGE = 100
    }
}

internal fun link(
    id: String,
    level: RelationLevel,
    eligibleFor: RelationLevel? = null,
    activeWeeks: Int = 0,
    needed: Int? = null,
) = RelationLink(id, level, level, null, RelationProgress(activeWeeks, needed, emptyList()), eligibleFor)

internal fun refused(code: String) = NetworkResult.Failure(ApiError(message = "refused", code = code, httpStatus = 409))
