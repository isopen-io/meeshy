package me.meeshy.sdk.translation

import me.meeshy.sdk.net.ApiError
import me.meeshy.sdk.net.MeeshyApi
import me.meeshy.sdk.net.NetworkResult
import me.meeshy.sdk.net.api.TranslationRequestBody
import me.meeshy.sdk.net.api.TranslationRequestsApi
import me.meeshy.sdk.net.apiCall
import javax.inject.Inject

/** Ce que rend un envoi : la demande servie, un refus, ou pas de réponse (elle repartira). */
sealed interface TranslationAskOutcome {
    data class Served(val request: TranslationRequest) : TranslationAskOutcome
    data class Refused(val failure: TranslationRequest.Failure) : TranslationAskOutcome
    data object NoAnswer : TranslationAskOutcome
}

interface TranslationRequestsProviding {
    suspend fun ask(target: TranslationRequest.Target, language: String): TranslationAskOutcome

    /** `null` : le serveur n'a pas répondu. */
    suspend fun mine(): List<TranslationRequest>?
}

class TranslationRequestsService @Inject constructor(private val api: TranslationRequestsApi) : TranslationRequestsProviding {

    override suspend fun ask(target: TranslationRequest.Target, language: String): TranslationAskOutcome =
        when (val result = apiCall { api.ask(TranslationRequestBody(target, language)) }) {
            is NetworkResult.Success -> TranslationAskOutcome.Served(result.data)
            is NetworkResult.Failure -> outcomeOf(result.error)
        }

    override suspend fun mine(): List<TranslationRequest>? =
        (apiCall { api.mine() } as? NetworkResult.Success)?.data?.mapNotNull { raw ->
            runCatching { MeeshyApi.json.decodeFromJsonElement(TranslationRequest.serializer(), raw) }.getOrNull()
        }

    internal companion object {
        fun outcomeOf(error: ApiError): TranslationAskOutcome {
            val status = error.httpStatus ?: return TranslationAskOutcome.NoAnswer
            val code = error.code?.takeIf { it.startsWith("TRANSLATION_") }
            return TranslationAskOutcome.Refused(
                when {
                    code != null -> translationFailureOf(code)
                    status == 403 -> TranslationRequest.Failure.NOT_ALLOWED
                    status == 404 -> TranslationRequest.Failure.CONTENT_GONE
                    status == 422 -> TranslationRequest.Failure.UNSUPPORTED_PAIR
                    else -> TranslationRequest.Failure.UNAVAILABLE
                },
            )
        }
    }
}
