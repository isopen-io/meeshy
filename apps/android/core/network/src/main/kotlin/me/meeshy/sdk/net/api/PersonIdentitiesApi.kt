package me.meeshy.sdk.net.api

import dagger.Module
import dagger.Provides
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import javax.inject.Singleton
import me.meeshy.sdk.model.ApiConversation
import me.meeshy.sdk.model.ApiResponse
import me.meeshy.sdk.model.identity.PersonIdentitiesPayload
import me.meeshy.sdk.model.net.IdentityRefOptIn
import me.meeshy.sdk.net.ConditionalResult
import me.meeshy.sdk.net.MeeshyApi
import me.meeshy.sdk.net.conditionalApiCall
import retrofit2.Response
import me.meeshy.sdk.net.routes.ApiRoutesUsers
import retrofit2.http.GET
import retrofit2.http.Header
import retrofit2.http.Query
import retrofit2.http.Tag

/**
 * `GET /api/v1/users/identities?ids=` (#23242) : les identités que le lecteur peut voir parmi 100 identifiants au plus.
 * Une personne absente (inconnue, ou qui a bloqué le lecteur) n'est pas dans la réponse. Budget d'identifiants distincts
 * par compte et par adresse : `429 IDENTITY_LOOKUP_BUDGET_EXCEEDED` / `503 IDENTITY_LOOKUP_BUDGET_UNAVAILABLE`, jamais
 * rejoués ([me.meeshy.sdk.model.net.RetryDecision]).
 */
interface PersonIdentitiesApi {
    @GET(ApiRoutesUsers.IDENTITIES)
    suspend fun identities(@Query("ids") ids: String): ApiResponse<PersonIdentitiesPayload>

    companion object {
        /** La borne de la passerelle (`MAX_IDENTITIES_PER_REQUEST`). */
        const val MAX_IDS_PER_REQUEST: Int = 100
    }
}

/**
 * `GET /conversations` demandé AVEC `identity-ref` (#23275) : les mêmes lectures que [ConversationApi.list] et
 * [ConversationApi.listConditional], étiquetées [IdentityRefOptIn] pour que [me.meeshy.sdk.net.ClientCapabilitiesInterceptor]
 * annonce la capacité sur elles seules. Seul un appelant qui complète les personnes réduites avant d'écrire, et qui relit
 * la page sans l'étiquette quand une identité ne se résout pas, passe par ici.
 */
interface IdentityRefConversationListApi {
    @GET("conversations")
    suspend fun list(
        @Query("offset") offset: Int?,
        @Query("limit") limit: Int?,
        @Query("updatedSince") updatedSince: String?,
        @Tag identityRef: IdentityRefOptIn = IdentityRefOptIn,
    ): ApiResponse<List<ApiConversation>>

    @GET("conversations")
    suspend fun listConditional(
        @Query("offset") offset: Int?,
        @Query("limit") limit: Int?,
        @Query("updatedSince") updatedSince: String?,
        @Header("If-None-Match") ifNoneMatch: String?,
        @Tag identityRef: IdentityRefOptIn = IdentityRefOptIn,
    ): Response<ApiResponse<List<ApiConversation>>>
}

suspend fun IdentityRefConversationListApi.listConditionalResult(
    offset: Int?,
    limit: Int?,
    updatedSince: String?,
    ifNoneMatch: String?,
): ConditionalResult<List<ApiConversation>> =
    conditionalApiCall { listConditional(offset, limit, updatedSince, ifNoneMatch) }

/** Une interface neuve = son module (NetworkModule est gelé). */
@Module
@InstallIn(SingletonComponent::class)
internal object PersonIdentitiesApiModule {

    @Provides
    @Singleton
    fun providesPersonIdentitiesApi(api: MeeshyApi): PersonIdentitiesApi = api.service(PersonIdentitiesApi::class.java)

    @Provides
    @Singleton
    fun providesIdentityRefConversationListApi(api: MeeshyApi): IdentityRefConversationListApi =
        api.service(IdentityRefConversationListApi::class.java)
}
