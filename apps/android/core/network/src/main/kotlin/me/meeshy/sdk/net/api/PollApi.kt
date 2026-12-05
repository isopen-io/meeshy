package me.meeshy.sdk.net.api

import dagger.Module
import dagger.Provides
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import me.meeshy.sdk.model.ApiResponse
import me.meeshy.sdk.model.poll.PollCreateRequest
import me.meeshy.sdk.model.poll.PollCreated
import me.meeshy.sdk.model.poll.PollResults
import me.meeshy.sdk.model.poll.PollVoteRequest
import me.meeshy.sdk.net.MeeshyApi
import me.meeshy.sdk.net.routes.ApiRoutesConversations
import retrofit2.http.Body
import retrofit2.http.DELETE
import retrofit2.http.GET
import retrofit2.http.POST
import retrofit2.http.PUT
import retrofit2.http.Path

/**
 * Le sondage dans un message (#12638, #21277) — les cinq routes de `services/gateway/src/routes/conversations/polls.ts`.
 * Un membre vivant seulement ; dans une conversation chiffrée de bout en bout, créer, voter et retirer son vote sont
 * refusés `409 POLL_E2EE_UNSUPPORTED`.
 */
interface PollApi {
    /** Crée le message `poll` et son sondage : 201, ou 200 et le MÊME sondage quand la clé d'idempotence est rejouée. */
    @POST(ApiRoutesConversations.BY_ID_POLLS)
    suspend fun create(@Path("id") conversationId: String, @Body body: PollCreateRequest): ApiResponse<PollCreated>

    /** Les résultats, vus par ce membre (son choix compris). */
    @GET(ApiRoutesConversations.BY_ID_MESSAGES_BY_MESSAGE_ID_POLL)
    suspend fun results(@Path("id") conversationId: String, @Path("messageId") messageId: String): ApiResponse<PollResults>

    /** Pose ou remplace SON vote : 409 `POLL_CLOSED`, 400 `POLL_INVALID_CHOICE`. */
    @PUT(ApiRoutesConversations.BY_ID_MESSAGES_BY_MESSAGE_ID_POLL_VOTE)
    suspend fun vote(
        @Path("id") conversationId: String,
        @Path("messageId") messageId: String,
        @Body body: PollVoteRequest,
    ): ApiResponse<PollResults>

    /** Retire son vote. */
    @DELETE(ApiRoutesConversations.BY_ID_MESSAGES_BY_MESSAGE_ID_POLL_VOTE)
    suspend fun retractVote(@Path("id") conversationId: String, @Path("messageId") messageId: String): ApiResponse<PollResults>

    /** L'auteur ferme le sondage : 403 `POLL_NOT_CREATOR` pour tout autre membre. */
    @POST(ApiRoutesConversations.BY_ID_MESSAGES_BY_MESSAGE_ID_POLL_CLOSE)
    suspend fun close(@Path("id") conversationId: String, @Path("messageId") messageId: String): ApiResponse<PollResults>
}

@Module
@InstallIn(SingletonComponent::class)
internal object PollRoutesModule {

    @Provides
    fun providesPollApi(api: MeeshyApi): PollApi = api.service(PollApi::class.java)
}
