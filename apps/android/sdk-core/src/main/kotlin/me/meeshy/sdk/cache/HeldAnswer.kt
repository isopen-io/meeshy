package me.meeshy.sdk.cache

import me.meeshy.sdk.model.ApiResponse
import me.meeshy.sdk.net.ApiError
import me.meeshy.sdk.net.ConditionalResult
import me.meeshy.sdk.net.NetworkResult
import me.meeshy.sdk.net.conditionalApiCall
import retrofit2.Response

/**
 * La dernière réponse d'une route et son validateur, tenus en mémoire : la relecture part avec `If-None-Match`, et un 304
 * rend ce qui est tenu (#26652). La validité reste jugée par la passerelle à CHAQUE lecture, donc rien n'est jamais servi
 * plus vieux que ce qu'elle confirme. [owner] : ce qui est tenu pour un compte ne sert pas au suivant.
 */
internal class HeldAnswer<T : Any>(private val owner: () -> String?) {

    private data class Held<T>(val owner: String?, val etag: String, val data: T)

    @Volatile
    private var held: Held<T>? = null

    suspend fun read(call: suspend (ifNoneMatch: String?) -> Response<ApiResponse<T>>): NetworkResult<T> {
        val reader = owner()
        val sent = held?.takeIf { it.owner == reader }
        return when (val answer = conditionalApiCall { call(sent?.etag) }) {
            is ConditionalResult.Fresh -> {
                held = answer.etag?.let { Held(reader, it, answer.data) }
                NetworkResult.Success(answer.data)
            }
            ConditionalResult.NotModified -> sent?.let { NetworkResult.Success(it.data) } ?: unanswered()
            is ConditionalResult.Failure -> NetworkResult.Failure(answer.error)
        }
    }

    /** Un 304 sans validateur envoyé : la passerelle ne l'émet pas ; la lecture reste un échec, jamais une valeur inventée. */
    private fun unanswered(): NetworkResult<T> = NetworkResult.Failure(ApiError("Not modified", code = "NOT_MODIFIED", httpStatus = 304))
}
