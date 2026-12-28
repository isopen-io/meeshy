package me.meeshy.sdk.net.api

import me.meeshy.sdk.model.ApiResponse
import me.meeshy.sdk.model.call.ActiveCallSession
import retrofit2.http.GET
import retrofit2.http.Path
import retrofit2.http.Query

/**
 * Active-call discovery — port of iOS `ActiveCallService` (parité rejoin
 * 2026-07-12). Two gateway routes (`services/gateway/src/routes/calls-consultation.ts`),
 * both serializing `callSessionSchema`; `data` is null when no call is
 * active:
 *
 * - `GET /conversations/:id/active-call` — the conversation-scoped probe a
 *   header/live-bubble affordance revalidates before offering « Rejoindre » ;
 * - `GET /calls/active` — crash recovery: the user's own active call across
 *   all conversations, for an app relaunch that lost its call session.
 *
 * `activeCall()` is read once, at the first connected socket, by the launch resume (#24466). It asks for « aucun appel »
 * as an answer ([ABSENCE_IS_AN_ANSWER], #26649): `200` with `data: null`. A gateway that predates the parameter ignores
 * it and keeps its `404 NO_ACTIVE_CALL`, which means the same.
 */
interface ActiveCallApi {
    @GET("conversations/{conversationId}/active-call")
    suspend fun activeCallForConversation(
        @Path("conversationId") conversationId: String,
    ): ApiResponse<ActiveCallSession>

    @GET("calls/active")
    suspend fun activeCall(@Query("absence") absence: String = ABSENCE_IS_AN_ANSWER): ApiResponse<ActiveCallSession>

    companion object {
        const val ABSENCE_IS_AN_ANSWER: String = "ok"
    }
}
