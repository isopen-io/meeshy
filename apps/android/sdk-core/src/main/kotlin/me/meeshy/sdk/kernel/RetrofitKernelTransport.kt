package me.meeshy.sdk.kernel

import dagger.Binds
import dagger.Module
import dagger.Provides
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import javax.inject.Inject
import javax.inject.Singleton
import me.meeshy.core.kernel.scenes.KernelSceneMediaProviding
import me.meeshy.core.kernel.service.KernelDepositingServiceProviding
import me.meeshy.core.kernel.service.KernelRequest
import me.meeshy.core.kernel.service.KernelResponse
import me.meeshy.core.kernel.service.KernelService
import me.meeshy.core.kernel.service.KernelServiceProviding
import me.meeshy.core.kernel.service.KernelTransport
import me.meeshy.sdk.net.MeeshyApi
import me.meeshy.sdk.net.TokenStore
import me.meeshy.sdk.net.withoutReplay
import me.meeshy.sdk.session.SessionRevocationLog
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.RequestBody
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.ResponseBody
import retrofit2.Response
import retrofit2.http.Body
import retrofit2.http.DELETE
import retrofit2.http.GET
import retrofit2.http.Header
import retrofit2.http.Headers
import retrofit2.http.POST
import retrofit2.http.PUT
import retrofit2.http.QueryMap
import retrofit2.http.Url

/**
 * Les quatre verbes du coffre sur le client AUTHENTIFIÉ partagé (Bearer, rafraîchissement, épinglage SPKI). Le
 * chemin arrive résolu de [me.meeshy.core.kernel.service.KernelRoute], relatif à `/api/v1/`, et la réponse reste
 * brute : [KernelService] lit lui-même les refus.
 */
internal interface KernelHttpRoutes {
    @Headers(READS_DEPOSITS)
    @GET
    suspend fun get(
        @Url path: String,
        @QueryMap query: Map<String, String>,
        @Header(SESSION_HEADER) session: String?,
    ): Response<ResponseBody>

    @Headers(READS_DEPOSITS)
    @POST
    suspend fun post(
        @Url path: String,
        @Body body: RequestBody,
        @Header(SESSION_HEADER) session: String?,
        @Header(DEPOSIT_HEADER) deposit: String?,
    ): Response<ResponseBody>

    @Headers(READS_DEPOSITS)
    @PUT
    suspend fun put(
        @Url path: String,
        @Body body: RequestBody,
        @Header(SESSION_HEADER) session: String?,
        @Header(DEPOSIT_HEADER) deposit: String?,
    ): Response<ResponseBody>

    @Headers(READS_DEPOSITS)
    @DELETE
    suspend fun delete(
        @Url path: String,
        @Header(SESSION_HEADER) session: String?,
        @Header(DEPOSIT_HEADER) deposit: String?,
    ): Response<ResponseBody>

    companion object {
        /** Le jeton de session du coffre ; il ne remplace jamais la session du compte. */
        const val SESSION_HEADER: String = "X-Kernel-Session"

        /** Le jeton d'UN ajout sans code (#25158) : il ne sert qu'à envoyer et valider cet élément. */
        const val DEPOSIT_HEADER: String = "X-Kernel-Deposit"

        /** Cette version lit les ajouts sans code (#25158) : sans lui, la passerelle ne sert que ceux déjà convertis. */
        const val READS_DEPOSITS: String = "X-Kernel-Deposits: 1"
    }
}

internal class RetrofitKernelTransport(private val routes: KernelHttpRoutes) : KernelTransport {

    @Inject
    constructor(api: MeeshyApi) : this(api.service(KernelHttpRoutes::class.java))

    override suspend fun send(request: KernelRequest): KernelResponse =
        if (request.replaysItself) withoutReplay { exchanged(request) } else exchanged(request)

    private suspend fun exchanged(request: KernelRequest): KernelResponse {
        val response = when (request.method) {
            "GET" -> routes.get(request.path, LinkedHashMap(request.query.toMap()), request.session)
            "POST" -> routes.post(request.path, body(request), request.session, request.deposit)
            "PUT" -> routes.put(request.path, body(request), request.session, request.deposit)
            "DELETE" -> routes.delete(request.path, request.session, request.deposit)
            else -> throw IllegalArgumentException("verbe non pris en charge : ${request.method}")
        }
        val bytes = if (response.isSuccessful) response.body()?.use { it.bytes() } else response.errorBody()?.use { it.bytes() }
        return KernelResponse(response.code(), bytes ?: ByteArray(0), response.headers()["Date"], response.headers()["Retry-After"])
    }

    private fun body(request: KernelRequest): RequestBody {
        request.raw?.let { return it.toRequestBody(OCTET_STREAM) }
        return (request.json ?: "{}").toRequestBody(JSON)
    }

    private companion object {
        val JSON = "application/json".toMediaType()
        val OCTET_STREAM = "application/octet-stream".toMediaType()
    }
}

@Module
@InstallIn(SingletonComponent::class)
internal interface KernelTransportModule {
    @Binds
    fun bindTransport(transport: RetrofitKernelTransport): KernelTransport

    companion object {
        @Provides
        @Singleton
        fun provideKernelService(transport: KernelTransport, tokens: TokenStore): KernelService =
            KernelService(transport, account = { tokens.userId }, onUnrevoked = SessionRevocationLog::vaultSessionLeftOpen)

        @Provides
        fun provideKernelServiceProviding(service: KernelService): KernelServiceProviding = service

        /** L'ajout sans code (#25158) : sans coffre ouvert, donc hors de [KernelServiceProviding]. */
        @Provides
        fun provideKernelDepositing(service: KernelService): KernelDepositingServiceProviding = service

        /** La source « Scènes » (`GET /me/media-library`) passe par le même service que le coffre, comme sur iOS. */
        @Provides
        fun provideSceneMedia(service: KernelService): KernelSceneMediaProviding = service
    }
}
