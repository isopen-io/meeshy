package me.meeshy.sdk.post

import javax.inject.Inject
import javax.inject.Singleton
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.async
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import me.meeshy.sdk.model.ContentRemovalReason
import me.meeshy.sdk.model.PublicationVisibilityModeration
import me.meeshy.sdk.model.StoryVisibility
import me.meeshy.sdk.net.ApiError
import me.meeshy.sdk.net.NetworkResult
import me.meeshy.sdk.net.api.ContentRemovalBody
import me.meeshy.sdk.net.api.PostApi
import me.meeshy.sdk.net.api.PostGestureRequest
import me.meeshy.sdk.net.api.PublicationModerationRequest
import me.meeshy.sdk.net.apiCall
import me.meeshy.sdk.net.apiCallUnit

/**
 * Les gestes de modération d'un contenu qu'on n'a pas écrit : retirer un post, retirer un commentaire, rendre une
 * publication privée, changer sa visibilité. Le motif d'un retrait est validé (3 à 500 caractères après rognage) AVANT tout
 * appel ; un motif refusé ne touche jamais le réseau. La passerelle tranche le droit.
 */
@Singleton
class PostModerationRepository @Inject constructor(
    private val postApi: PostApi,
) {
    /** L'écriture d'une visibilité survit à l'écran qui l'a demandée : un menu fermé ne laisse pas un niveau sans réponse. */
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined)
    private val written = MutableStateFlow<Map<String, StoryVisibility>>(emptyMap())

    /** L'audience que la modération vient de donner à une publication, en attendant qu'elle soit resservie. */
    val visibilities: StateFlow<Map<String, StoryVisibility>> = written.asStateFlow()

    suspend fun removePost(postId: String, reason: String): NetworkResult<Unit> =
        withReason(reason) { clean -> apiCallUnit { postApi.deleteWithReason(postId, ContentRemovalBody(clean)) } }

    suspend fun removeComment(postId: String, commentId: String, reason: String): NetworkResult<Unit> =
        withReason(reason) { clean -> apiCallUnit { postApi.deleteCommentWithReason(postId, commentId, ContentRemovalBody(clean)) } }

    suspend fun makePrivate(postId: String, authorId: String, reason: String): NetworkResult<Unit> =
        withReason(reason) { clean ->
            val request = PublicationModerationRequest(action = MAKE_PRIVATE, postIds = listOf(postId), reason = clean)
            when (val result = apiCall { postApi.moderatePublications(authorId, request) }) {
                is NetworkResult.Failure -> result
                is NetworkResult.Success ->
                    if (result.data.isApplied(postId)) {
                        NetworkResult.Success(Unit)
                    } else {
                        NetworkResult.Failure(ApiError(message = "Moderation not applied", code = NOT_APPLIED))
                    }
            }
        }

    /**
     * « Visibilité… » (#26974) : [visibilities] montre le niveau aussitôt, puis celui que la passerelle a écrit ; un refus
     * remet celui d'avant. La raison arrive jugée par [PublicationVisibilityModeration.reason], selon le rang de qui agit.
     */
    suspend fun setVisibility(
        postId: String,
        level: StoryVisibility,
        reason: PublicationVisibilityModeration.Reason.Accepted,
    ): NetworkResult<Unit> = scope.async { writeVisibility(postId, level, reason.text) }.await()

    private suspend fun writeVisibility(postId: String, level: StoryVisibility, reason: String?): NetworkResult<Unit> {
        val before = written.value[postId]
        remember(postId, level)
        val request = PostGestureRequest(gesture = SET_VISIBILITY, visibility = level.wire, reason = reason)
        return when (val result = apiCall { postApi.applyPostGesture(postId, request) }) {
            is NetworkResult.Success -> {
                remember(postId, StoryVisibility.fromWire(result.data.visibility))
                NetworkResult.Success(Unit)
            }
            is NetworkResult.Failure -> {
                remember(postId, before)
                result
            }
        }
    }

    private fun remember(postId: String, level: StoryVisibility?) {
        written.update { if (level == null) it - postId else it + (postId to level) }
    }

    private suspend fun withReason(
        reason: String,
        call: suspend (String) -> NetworkResult<Unit>,
    ): NetworkResult<Unit> {
        val clean = ContentRemovalReason.normalized(reason)
            ?: return NetworkResult.Failure(ApiError(message = "Invalid removal reason", code = INVALID_REASON))
        return call(clean)
    }

    companion object {
        const val INVALID_REASON = "INVALID_REMOVAL_REASON"
        const val NOT_APPLIED = "MODERATION_NOT_APPLIED"
        private const val SET_VISIBILITY = "set-visibility"
        private const val MAKE_PRIVATE = "make-private"
    }
}
