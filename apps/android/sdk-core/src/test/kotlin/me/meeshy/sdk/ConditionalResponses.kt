package me.meeshy.sdk

import me.meeshy.sdk.model.ApiResponse
import okhttp3.Headers
import okhttp3.Protocol
import okhttp3.Request
import okhttp3.ResponseBody.Companion.toResponseBody
import retrofit2.Response

/** Une réponse 200 sous son validateur, telle que Retrofit la rend à une lecture conditionnelle. */
internal fun <T> servedResponse(data: T, etag: String? = null): Response<ApiResponse<T>> = Response.success(
    ApiResponse(success = true, data = data),
    etag?.let { Headers.headersOf("ETag", it) } ?: Headers.headersOf(),
)

/** 304 : le validateur envoyé vaut encore, il n'y a pas de corps. */
internal fun <T> notModifiedResponse(): Response<ApiResponse<T>> = refusedResponse(304)

/** Un refus porté par son seul statut. */
internal fun <T> refusedResponse(status: Int): Response<ApiResponse<T>> = Response.error(
    "".toResponseBody(null),
    okhttp3.Response.Builder()
        .request(Request.Builder().url("https://gate.meeshy.me/api/v1/").build())
        .protocol(Protocol.HTTP_1_1)
        .code(status)
        .message("status $status")
        .build(),
)
