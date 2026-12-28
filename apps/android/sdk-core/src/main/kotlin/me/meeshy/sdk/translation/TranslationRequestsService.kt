package me.meeshy.sdk.translation

import kotlinx.serialization.json.JsonElement
import me.meeshy.sdk.net.ApiError
import me.meeshy.sdk.net.MeeshyApi
import me.meeshy.sdk.net.NetworkResult
import me.meeshy.sdk.net.api.TranslationRequestBatchBody
import me.meeshy.sdk.net.api.TranslationRequestBatchEntry
import me.meeshy.sdk.net.api.TranslationRequestBody
import me.meeshy.sdk.net.api.TranslationRequestsApi
import me.meeshy.sdk.net.apiCall
import javax.inject.Inject
import javax.inject.Singleton

/** Ce que rend un envoi : la demande servie, un refus, un frein ou pas de réponse (dans les deux cas, elle repartira). */
sealed interface TranslationAskOutcome {
    data class Served(val request: TranslationRequest) : TranslationAskOutcome
    data class Refused(val failure: TranslationRequest.Failure) : TranslationAskOutcome

    /** Trop de demandes à la fois (#26658) : le serveur n'a rien dit de celle-ci, elle repart une fois la minute passée. */
    data object Throttled : TranslationAskOutcome
    data object NoAnswer : TranslationAskOutcome
}

interface TranslationRequestsProviding {
    suspend fun ask(target: TranslationRequest.Target, language: String): TranslationAskOutcome

    /** Plusieurs contenus dans une même langue, chacun avec son issue, dans l'ordre. Le premier frein retient ceux qui suivent. */
    suspend fun askTogether(targets: List<TranslationRequest.Target>, language: String): List<TranslationAskOutcome> =
        askOneByOne(targets, language)

    /** Le frein vaut pour tout le compte : ce qui suit le premier n'est pas envoyé pour être refusé à son tour. */
    suspend fun askOneByOne(targets: List<TranslationRequest.Target>, language: String): List<TranslationAskOutcome> =
        targets.untilThrottled { listOf(ask(it, language)) }

    /** `null` : le serveur n'a pas répondu. */
    suspend fun mine(): List<TranslationRequest>?
}

/** Les issues de chaque envoi, dans l'ordre ; après le premier frein, chaque élément restant est dit freiné sans partir. */
private inline fun <T> List<T>.untilThrottled(send: (T) -> List<TranslationAskOutcome>): List<TranslationAskOutcome> {
    val outcomes = mutableListOf<TranslationAskOutcome>()
    forEach { next -> outcomes += if (TranslationAskOutcome.Throttled in outcomes) listOf(TranslationAskOutcome.Throttled) else send(next) }
    return outcomes
}

@Singleton
class TranslationRequestsService @Inject constructor(private val api: TranslationRequestsApi) : TranslationRequestsProviding {

    /** Une passerelle d'avant les lots se retient pour la session : ses demandes repartent une par une. */
    @Volatile
    private var isUnitOnly = false

    override suspend fun ask(target: TranslationRequest.Target, language: String): TranslationAskOutcome =
        when (val result = apiCall { api.ask(TranslationRequestBody(target, language)) }) {
            is NetworkResult.Success -> TranslationAskOutcome.Served(result.data)
            is NetworkResult.Failure -> outcomeOf(result.error)
        }

    override suspend fun askTogether(targets: List<TranslationRequest.Target>, language: String): List<TranslationAskOutcome> =
        targets.chunked(TranslationRequestBatchBody.MAX_TARGETS)
            .untilThrottled { batch -> if (batch.size == 1 || isUnitOnly) askOneByOne(batch, language) else askBatch(batch, language) }
            .let { outcomes -> outcomes + List(targets.size - outcomes.size) { TranslationAskOutcome.Throttled } }

    private suspend fun askBatch(batch: List<TranslationRequest.Target>, language: String): List<TranslationAskOutcome> =
        when (val result = apiCall { api.askTogether(TranslationRequestBatchBody(batch, language)) }) {
            is NetworkResult.Success -> batch.indices.map { outcomeOfEntry(result.data.getOrNull(it)) }
            is NetworkResult.Failure ->
                if (result.error.httpStatus == HTTP_BAD_REQUEST) {
                    isUnitOnly = true
                    askOneByOne(batch, language)
                } else {
                    batch.map { outcomeOf(result.error) }
                }
        }

    /** Un contenu sans réponse lisible reste « à envoyer » : le redemander ne lance rien de plus. */
    private fun outcomeOfEntry(entry: TranslationRequestBatchEntry?): TranslationAskOutcome {
        entry?.refusal?.let { return outcomeOf(ApiError(message = "", code = it.code, httpStatus = it.status)) }
        return entry?.request?.let(::read)?.let(TranslationAskOutcome::Served) ?: TranslationAskOutcome.NoAnswer
    }

    override suspend fun mine(): List<TranslationRequest>? =
        (apiCall { api.mine() } as? NetworkResult.Success)?.data?.mapNotNull(::read)

    private fun read(raw: JsonElement): TranslationRequest? =
        runCatching { MeeshyApi.json.decodeFromJsonElement(TranslationRequest.serializer(), raw) }.getOrNull()

    internal companion object {
        private const val HTTP_BAD_REQUEST = 400

        fun outcomeOf(error: ApiError): TranslationAskOutcome {
            val status = error.httpStatus ?: return TranslationAskOutcome.NoAnswer
            if (status == 429) return TranslationAskOutcome.Throttled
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
