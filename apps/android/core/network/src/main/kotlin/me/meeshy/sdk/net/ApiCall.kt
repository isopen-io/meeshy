package me.meeshy.sdk.net

import kotlinx.serialization.SerializationException
import kotlinx.serialization.decodeFromString
import kotlinx.serialization.json.JsonPrimitive
import me.meeshy.sdk.model.ApiResponse
import me.meeshy.sdk.model.ApiResponseMeta
import me.meeshy.sdk.model.DeletionAcknowledgement
import me.meeshy.sdk.model.Pagination
import me.meeshy.sdk.model.feedback.DailyGestureLimit
import me.meeshy.sdk.model.e2ee.EndToEndParticipantWithoutDevice
import me.meeshy.sdk.model.net.MaskedEmailOwner
import me.meeshy.sdk.model.net.NewcomerSlowMode
import okhttp3.ResponseBody
import retrofit2.HttpException
import retrofit2.Response
import java.io.IOException

/** [apiCall]'s payload plus the envelope's `pagination` block, which [apiCall] discards. */
data class PagedResult<T>(val data: T, val pagination: Pagination?, val meta: ApiResponseMeta? = null) {
    /** Ancre de la suite (curseur) de cette page, `null` quand il n'y en a plus. */
    val nextCursor: String? get() = pagination?.nextCursor
}

/**
 * Projette une enveloppe de refus en [ApiError] — le SITE UNIQUE qui décide ce
 * qu'un refus TRANSPORTE. Les trois clés qui QUALIFIENT le refus (`field`,
 * `suggestions`, `violations`) vivent à la RACINE de l'enveloppe, à côté de
 * `code` et jamais sous `error` ; les lire ici, et non chez chaque appelant,
 * est ce qui permet à un écran de poser chaque refus sous SON champ.
 */
private fun ApiResponse<*>.toApiError(
    fallbackMessage: String,
    fallbackCode: String?,
    httpStatus: Int?,
    retryAfterHeader: String? = null,
): ApiError {
    val refusalCode = code ?: fallbackCode
    return ApiError(
        message = error ?: message ?: fallbackMessage,
        code = refusalCode,
        httpStatus = httpStatus,
        fieldName = fieldName,
        suggestions = suggestions.orEmpty(),
        violations = violations.orEmpty(),
        limit = limit,
        unlinked = unlinked,
        emailOwner = MaskedEmailOwner.from(emailOwner),
        resetAtEpochMillis = DailyGestureLimit.parseInstant(resetAt),
        lockedUntilEpochMillis = DailyGestureLimit.parseInstant(lockedUntil),
        retryAfterSeconds = retryAfterSecondsOf(httpStatus, refusalCode, retryAfterHeader),
        requiredConsents = requiredConsents,
        withoutDeviceUserIds = EndToEndParticipantWithoutDevice.userIdsFrom(withoutDeviceUserIds),
        reason = (reason as? JsonPrimitive)?.takeIf { it.isString }?.content?.takeIf { it.isNotBlank() },
        servedMessage = message,
    )
}

/**
 * Le délai d'un refus TEMPORAIRE : le mode lent des nouveaux comptes lit `Retry-After` puis `retryAfter` de l'enveloppe
 * (plancher d'une seconde) ; une limite du jour garde le `retryAfter` de l'enveloppe quand il est servi.
 */
private fun ApiResponse<*>.retryAfterSecondsOf(httpStatus: Int?, refusalCode: String?, header: String?): Int? =
    NewcomerSlowMode.from(httpStatus ?: 0, refusalCode, header, retryAfter)?.retryAfterSeconds
        ?: retryAfter?.takeIf { DailyGestureLimit.isDailyLimitCode(refusalCode) }?.let { NewcomerSlowMode.seconds(it) }

/**
 * Turns a Retrofit [HttpException] into an [ApiError] carrying the GATEWAY'S OWN
 * `code`/`error` when its body decodes as an [ApiResponse] envelope, instead of only
 * the synthetic `"HTTP_$status"` — otherwise two endpoints answering the same status
 * for different reasons (e.g. `/me/account/deletion`'s `409 ALREADY_PENDING` vs.
 * `409 NO_EMAIL`) are indistinguishable to every caller that discriminates on
 * [ApiError.code]. Best-effort: an absent/malformed body falls back to the prior
 * synthetic shape unchanged, so a caller that only ever checked [ApiError.httpStatus]
 * sees no behavioural change.
 */
private fun apiErrorFromHttpException(e: HttpException): ApiError {
    val body = runCatching { e.response()?.errorBody()?.string() }.getOrNull()
    val envelope = body?.let { runCatching { MeeshyApi.json.decodeFromString<ApiResponse<Unit>>(it) }.getOrNull() }
    return envelope?.toApiError(
        fallbackMessage = e.message(),
        fallbackCode = "HTTP_${e.code()}",
        httpStatus = e.code(),
        retryAfterHeader = e.response()?.headers()?.get("Retry-After"),
    ) ?: ApiError(message = e.message(), code = "HTTP_${e.code()}", httpStatus = e.code())
}

/**
 * Run an API call returning the standard [ApiResponse] envelope and fold it into a
 * [NetworkResult], translating transport/HTTP exceptions into [ApiError].
 */
suspend fun <T> apiCall(block: suspend () -> ApiResponse<T>): NetworkResult<T> =
    try {
        val response = block()
        val data = response.data
        if (response.success && data != null) {
            NetworkResult.Success(data)
        } else {
            NetworkResult.Failure(
                response.toApiError(fallbackMessage = "Unknown error", fallbackCode = null, httpStatus = null),
            )
        }
    } catch (e: HttpException) {
        NetworkResult.Failure(apiErrorFromHttpException(e))
    } catch (e: IOException) {
        NetworkResult.Failure(
            ioApiError(e),
        )
    } catch (e: SerializationException) {
        NetworkResult.Failure(
            parseApiError(e),
        )
    }

/**
 * Variante de [apiCall] qui préserve `pagination` au lieu de la jeter — pour tout
 * appelant qui doit savoir s'il reste des pages (`hasMore`/`nextCursor`) plutôt que
 * de traiter chaque réponse comme un instantané complet.
 */
suspend fun <T> pagedApiCall(block: suspend () -> ApiResponse<T>): NetworkResult<PagedResult<T>> =
    try {
        val response = block()
        val data = response.data
        if (response.success && data != null) {
            NetworkResult.Success(PagedResult(data, response.pagination, response.meta))
        } else {
            NetworkResult.Failure(
                response.toApiError(fallbackMessage = "Unknown error", fallbackCode = null, httpStatus = null),
            )
        }
    } catch (e: HttpException) {
        NetworkResult.Failure(apiErrorFromHttpException(e))
    } catch (e: IOException) {
        NetworkResult.Failure(
            ioApiError(e),
        )
    } catch (e: SerializationException) {
        NetworkResult.Failure(
            parseApiError(e),
        )
    }

/**
 * Variante pour les enveloppes SANS champ `data` (`{"success":true}`) — p.ex. les
 * endpoints anti-enumeration (forgot-password) qui ne renvoient jamais de corps.
 * [apiCall] exige `data != null`, ce qui transformait ces succes en
 * "Unknown error" ; ici le succes de l'enveloppe suffit.
 */
suspend fun apiCallUnit(block: suspend () -> ApiResponse<Unit>): NetworkResult<Unit> =
    apiCall {
        val response = block()
        if (response.success && response.data == null) response.copy(data = Unit) else response
    }

/**
 * Run a raw `retrofit2.Response` call whose result rides in a response **header**
 * rather than the JSON body (e.g. a TUS session `POST` returning its session URL as
 * a `Location` header on `201 Created`, with no body — [ApiResponse]/[apiCall]
 * cannot express this shape). A non-2xx response or a missing [headerName] both fold
 * to [NetworkResult.Failure], the latter carrying no HTTP status (the request itself
 * succeeded; the server just didn't include the header the caller needed).
 */
suspend fun <T> headerCall(headerName: String, block: suspend () -> Response<T>): NetworkResult<String> =
    try {
        val response = block()
        if (!response.isSuccessful) {
            NetworkResult.Failure(
                ApiError(message = "Request failed", code = "HTTP_${response.code()}", httpStatus = response.code()),
            )
        } else {
            val value = response.headers()[headerName]
            if (value != null) {
                NetworkResult.Success(value)
            } else {
                NetworkResult.Failure(ApiError(message = "Missing $headerName header", code = "MISSING_HEADER"))
            }
        }
    } catch (e: HttpException) {
        NetworkResult.Failure(
            ApiError(message = e.message(), code = "HTTP_${e.code()}", httpStatus = e.code()),
        )
    } catch (e: IOException) {
        NetworkResult.Failure(
            ioApiError(e),
        )
    }

/**
 * Run a raw `retrofit2.Response<Unit>` call whose only signal is HTTP success/
 * failure — no body to decode, no header the caller needs (unlike [headerCall]). An
 * intermediate TUS chunk PATCH (204 No Content per the tus.io protocol) is the first
 * user: every chunk but the last only needs to know whether the PATCH landed.
 */
suspend fun chunkCall(block: suspend () -> Response<Unit>): NetworkResult<Unit> =
    try {
        val response = block()
        if (response.isSuccessful) {
            NetworkResult.Success(Unit)
        } else {
            NetworkResult.Failure(
                ApiError(message = "Request failed", code = "HTTP_${response.code()}", httpStatus = response.code()),
            )
        }
    } catch (e: HttpException) {
        NetworkResult.Failure(
            ApiError(message = e.message(), code = "HTTP_${e.code()}", httpStatus = e.code()),
        )
    } catch (e: IOException) {
        NetworkResult.Failure(
            ioApiError(e),
        )
    }

/**
 * Run an API call whose response does NOT use the standard [ApiResponse] envelope
 * (e.g. `{ success, count }`). [block] extracts the value directly; transport/HTTP
 * exceptions are folded into [NetworkResult.Failure].
 */
suspend fun <T> rawApiCall(block: suspend () -> T): NetworkResult<T> =
    try {
        NetworkResult.Success(block())
    } catch (e: HttpException) {
        NetworkResult.Failure(apiErrorFromHttpException(e))
    } catch (e: IOException) {
        NetworkResult.Failure(
            ioApiError(e),
        )
    } catch (e: SerializationException) {
        NetworkResult.Failure(
            parseApiError(e),
        )
    }

/**
 * Outcome of [conditionalApiCall] — a THIRD state beyond [NetworkResult]'s
 * Success/Failure, because "304 Not Modified" is neither: RFC 7232 says a 304
 * carries no body (there is nothing to decode), and it is not a failure — it is
 * the server CONFIRMING the validator the caller sent (`If-None-Match`) is still
 * current. #5188.
 */
sealed interface ConditionalResult<out T> {
    /**
     * A decoded 2xx body, plus the response's own `ETag` header (if any) to remember for next time, and [asked]: the query
     * of the request the server ANSWERED, as the client's interceptors completed it — not what the caller expected of them
     * before the request left (#26651).
     */
    data class Fresh<T>(
        val data: T,
        val pagination: Pagination?,
        val etag: String?,
        val meta: ApiResponseMeta? = null,
        val asked: Map<String, String> = emptyMap(),
    ) : ConditionalResult<T>

    /** 304 — the caller's held validator still matches; there is no body to read. */
    data object NotModified : ConditionalResult<Nothing>

    data class Failure(val error: ApiError) : ConditionalResult<Nothing>
}

/**
 * Same decode as [apiErrorFromHttpException], for a Retrofit [Response] that was
 * never thrown as an [HttpException] in the first place — [conditionalApiCall]'s
 * Retrofit method returns the raw `Response` (like [headerCall]/[chunkCall]), which
 * does not throw on a non-2xx status.
 */
private fun apiErrorFromResponse(response: Response<*>): ApiError {
    val body = runCatching { response.errorBody()?.string() }.getOrNull()
    val envelope = body?.let { runCatching { MeeshyApi.json.decodeFromString<ApiResponse<Unit>>(it) }.getOrNull() }
    return envelope?.toApiError(
        fallbackMessage = "HTTP ${response.code()}",
        fallbackCode = "HTTP_${response.code()}",
        httpStatus = response.code(),
        retryAfterHeader = response.headers()["Retry-After"],
    ) ?: ApiError(
        message = "HTTP ${response.code()}",
        code = "HTTP_${response.code()}",
        httpStatus = response.code(),
    )
}

private fun queryOf(response: Response<*>): Map<String, String> = response.raw().request.url.let { url ->
    url.queryParameterNames.associateWith { name -> url.queryParameter(name).orEmpty() }
}

/**
 * Runs a conditional GET (`If-None-Match`) whose Retrofit method returns the raw
 * [Response] rather than an unwrapped [ApiResponse] — required to reach the `ETag`
 * response HEADER (unreachable from the direct-return convention [apiCall]/
 * [pagedApiCall] use) and to tell a genuine 304 (no body) apart from a decoded 200,
 * since Retrofit's direct-return convention would otherwise fold BOTH into the same
 * generic [HttpException]. #5188 — the caller decides what to send as
 * `If-None-Match`; this only interprets what came back.
 */
suspend fun <T> conditionalApiCall(block: suspend () -> Response<ApiResponse<T>>): ConditionalResult<T> =
    try {
        val response = block()
        when {
            response.code() == 304 -> ConditionalResult.NotModified
            response.isSuccessful -> {
                val envelope = response.body()
                val data = envelope?.data
                if (envelope?.success == true && data != null) {
                    ConditionalResult.Fresh(data, envelope.pagination, response.headers()["ETag"], envelope.meta, queryOf(response))
                } else {
                    ConditionalResult.Failure(
                        envelope?.toApiError(
                            fallbackMessage = "Unknown error",
                            fallbackCode = null,
                            httpStatus = null,
                        ) ?: ApiError(message = "Unknown error"),
                    )
                }
            }
            else -> ConditionalResult.Failure(apiErrorFromResponse(response))
        }
    } catch (e: HttpException) {
        ConditionalResult.Failure(apiErrorFromHttpException(e))
    } catch (e: IOException) {
        ConditionalResult.Failure(ioApiError(e))
    } catch (e: SerializationException) {
        ConditionalResult.Failure(parseApiError(e))
    }

/**
 * Suppression tolérante : TOUT 2xx confirme, quelle que soit la charge (`{message}`,
 * `{messageId, deleted, meta}`, `{deleted:true}`, corps vide). Un 4xx/5xx reste un
 * [NetworkResult.Failure] portant le `code`/`error` de la passerelle. La méthode
 * Retrofit rend la [Response] brute pour atteindre le statut sans décoder la charge.
 */
suspend fun deletionCall(block: suspend () -> Response<ResponseBody>): NetworkResult<DeletionAcknowledgement> =
    try {
        val response = block()
        if (response.isSuccessful) {
            val body = runCatching { response.body()?.string() }.getOrNull()
            NetworkResult.Success(DeletionAcknowledgement.parse(body))
        } else {
            NetworkResult.Failure(apiErrorFromResponse(response))
        }
    } catch (e: HttpException) {
        NetworkResult.Failure(apiErrorFromHttpException(e))
    } catch (e: IOException) {
        NetworkResult.Failure(ioApiError(e))
    }
