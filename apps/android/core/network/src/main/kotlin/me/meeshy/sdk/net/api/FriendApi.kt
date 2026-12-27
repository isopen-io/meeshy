package me.meeshy.sdk.net.api

import me.meeshy.sdk.model.ApiResponse
import me.meeshy.sdk.model.ContactNameResult
import me.meeshy.sdk.model.EmailInvitationRequest
import me.meeshy.sdk.model.EmailInvitationResponse
import me.meeshy.sdk.model.FriendRequest
import me.meeshy.sdk.model.FriendRequestActionBody
import me.meeshy.sdk.model.FriendRequestActionResult
import me.meeshy.sdk.model.RespondFriendRequest
import me.meeshy.sdk.model.SendFriendRequest
import me.meeshy.sdk.model.friend.FriendSuggestionsPayload
import me.meeshy.sdk.net.routes.ApiRoutesDirectory
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import retrofit2.http.Body
import retrofit2.http.DELETE
import retrofit2.http.GET
import retrofit2.http.PATCH
import retrofit2.http.POST
import retrofit2.http.PUT
import retrofit2.http.Path
import retrofit2.http.Query

interface FriendApi {
    // #4254 — l'adresse CANONIQUE d'envoi (#4162) : elle porte l'union des
    // gardes des deux familles historiques, plus le blocage, qui n'existait
    // dans aucune.
    @POST("directory/friend-requests")
    suspend fun sendFriendRequest(@Body body: SendFriendRequest): ApiResponse<FriendRequest>

    // #4254 — la lecture CANONIQUE, par CURSEUR et dans les DEUX sens.
    // `pagination.nextCursor` est déjà déclaré sur `ApiResponse` (vérifié).
    // Les deux lectures par décalage plus bas restent servies jusqu'à ce que
    // leurs consommateurs basculent ; leur `offset` saute des lignes dès
    // qu'une demande est créée pendant la pagination.
    @GET("directory/friend-requests")
    suspend fun friendRequests(
        @Query("direction") direction: String = "received",
        @Query("status") status: String? = null,
        @Query("q") q: String? = null,
        @Query("cursor") cursor: String? = null,
        @Query("limit") limit: Int? = null,
        @Query("peerId") peerId: String? = null,
    ): ApiResponse<List<FriendRequest>>

    // #4162 — UN geste, UN verbe : accepter, refuser, annuler, écarter sont un
    // seul `PATCH … { action }`. Accepter / refuser rendent la demande (avec,
    // à l'acceptation, la conversation greffée par la passerelle).
    @PATCH("directory/friend-requests/{id}")
    suspend fun act(
        @Path("id") requestId: String,
        @Body body: FriendRequestActionBody,
    ): ApiResponse<FriendRequest>

    // Même adresse, autre forme de succès : `cancel` / `dismiss` SUPPRIMENT la
    // ligne et rendent `{ id, deleted, message }`. Un type distinct, tolérant,
    // parce qu'un type trop strict transformerait un succès serveur en échec
    // client (la file hors ligne ne serait jamais acquittée).
    @PATCH("directory/friend-requests/{id}")
    suspend fun actRemoving(
        @Path("id") requestId: String,
        @Body body: FriendRequestActionBody,
    ): ApiResponse<FriendRequestActionResult>

    // #21314 — les suggestions d'amis DU JOUR : une sélection stable toute la journée, dans l'ordre
    // servi, chacune avec ses raisons. Remplace la recherche à requête vide, que la passerelle
    // refuse (#12488).
    @GET("directory/suggestions")
    suspend fun suggestions(): ApiResponse<FriendSuggestionsPayload>

    // Écarter une personne proposée : elle ne revient pas avant le délai de la passerelle. La forme
    // du succès n'est pas lue (`JsonElement`) : seul le succès de l'enveloppe compte.
    @POST("directory/suggestions/{userId}/dismiss")
    suspend fun dismissSuggestion(@Path("userId") userId: String): ApiResponse<JsonElement>

    // #21419 — le nom personnel que le lecteur donne à une personne. Le corps est un objet JSON
    // (`ContactName.body`) : `{"name":"…"}` change, `{"name":null}` vide, et la clé est
    // obligatoire alors que le `Json` du projet omettrait le `null` d'une classe.
    @PUT(ApiRoutesDirectory.PEOPLE_BY_USER_ID_CONTACT_NAME)
    suspend fun setContactName(
        @Path("userId") userId: String,
        @Body body: JsonObject,
    ): ApiResponse<ContactNameResult>

    // ── Alias historiques ──────────────────────────────────────────────────
    // Gardés COMPILABLES et SERVIS tant que des passerelles installées ne
    // connaissent pas la route canonique (repli rétrocompatible du dépôt) et
    // que leurs consommateurs n'ont pas basculé. Le retrait attend le décompte
    // des appels Android (#4275) : aucun nouveau site ne doit les appeler.

    @Deprecated("Lecture par décalage : saute des lignes. Utiliser friendRequests (curseur).")
    @GET("friend-requests/received")
    suspend fun receivedRequests(
        @Query("offset") offset: Int? = null,
        @Query("limit") limit: Int? = null,
    ): ApiResponse<List<FriendRequest>>

    @Deprecated("Lecture par décalage : saute des lignes. Utiliser friendRequests (curseur).")
    @GET("friend-requests/sent")
    suspend fun sentRequests(
        @Query("offset") offset: Int? = null,
        @Query("limit") limit: Int? = null,
    ): ApiResponse<List<FriendRequest>>

    @Deprecated("Alias : utiliser act (PATCH directory/friend-requests/{id}).")
    @PATCH("friend-requests/{id}")
    suspend fun respond(
        @Path("id") requestId: String,
        @Body body: RespondFriendRequest,
    ): ApiResponse<FriendRequest>

    @Deprecated("Alias : utiliser actRemoving avec l'action dismiss.")
    @DELETE("friend-requests/{id}")
    suspend fun deleteRequest(@Path("id") requestId: String): ApiResponse<Unit>

    @POST("invitations/email")
    suspend fun sendEmailInvitation(
        @Body body: EmailInvitationRequest,
    ): ApiResponse<EmailInvitationResponse>
}
