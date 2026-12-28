package me.meeshy.sdk.translation

import com.google.common.truth.Truth.assertThat
import io.mockk.coEvery
import io.mockk.coVerify
import io.mockk.mockk
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.model.ApiResponse
import me.meeshy.sdk.net.MeeshyApi
import me.meeshy.sdk.net.api.TranslationRequestBatchBody
import me.meeshy.sdk.net.api.TranslationRequestBatchEntry
import me.meeshy.sdk.net.api.TranslationRequestBody
import me.meeshy.sdk.net.api.TranslationRequestsApi
import me.meeshy.sdk.translation.TranslationRequest.Kind
import me.meeshy.sdk.translation.TranslationRequest.Target
import okhttp3.ResponseBody.Companion.toResponseBody
import org.junit.Test
import retrofit2.HttpException
import retrofit2.Response

/** Une suite de contenus se demande en un envoi (C19) ; une passerelle d'avant les lots est servie un par un. */
class TranslationRequestsServiceTest {

    private val api = mockk<TranslationRequestsApi>()
    private val service = TranslationRequestsService(api)

    private fun targets(count: Int) = (1..count).map { Target(Kind.MESSAGE, "m$it") }

    private fun request(target: Target) = TranslationRequest(
        target = target, sourceLanguage = "es", targetLanguage = "fr", contentVersion = "v1", engine = TranslationEngine.MEESHY,
        stages = emptyList(), state = TranslationRequest.State.PENDING,
        requestedAt = "2027-01-15T08:00:01.000Z", updatedAt = "2027-01-15T08:00:05.000Z",
    )

    private fun entry(target: Target) = TranslationRequestBatchEntry(
        request = MeeshyApi.json.encodeToJsonElement(TranslationRequest.serializer(), request(target)),
    )

    private fun unitAnswers() {
        coEvery { api.ask(any()) } answers { ApiResponse(success = true, data = request(firstArg<TranslationRequestBody>().target)) }
    }

    @Test
    fun `une suite part en un envoi, chaque contenu avec son issue`() = runTest {
        val asked = targets(3)
        coEvery { api.askTogether(TranslationRequestBatchBody(asked, "fr")) } returns ApiResponse(
            success = true,
            data = listOf(
                entry(asked[0]),
                TranslationRequestBatchEntry(refusal = TranslationRequestBatchEntry.Refusal(404, "TRANSLATION_GONE")),
                TranslationRequestBatchEntry(),
            ),
        )

        val outcomes = service.askTogether(asked, "fr")

        assertThat(outcomes).containsExactly(
            TranslationAskOutcome.Served(request(asked[0])),
            TranslationAskOutcome.Refused(translationFailureOf("TRANSLATION_GONE")),
            TranslationAskOutcome.NoAnswer,
        ).inOrder()
        coVerify(exactly = 0) { api.ask(any()) }
    }

    @Test
    fun `au-dela de vingt la suite se decoupe, et un contenu seul garde sa route unitaire`() = runTest {
        unitAnswers()
        coEvery { api.askTogether(any()) } answers {
            ApiResponse(success = true, data = firstArg<TranslationRequestBatchBody>().targets.map(::entry))
        }

        assertThat(service.askTogether(targets(41), "fr")).hasSize(41)

        coVerify(exactly = 2) { api.askTogether(any()) }
        coVerify(exactly = 1) { api.ask(any()) }
    }

    @Test
    fun `une passerelle sans lot repond 400 une seule fois de la session`() = runTest {
        unitAnswers()
        coEvery { api.askTogether(any()) } throws HttpException(Response.error<Any>(400, "{}".toResponseBody()))

        repeat(2) { assertThat(service.askTogether(targets(3), "fr").toSet().size).isEqualTo(3) }

        coVerify(exactly = 1) { api.askTogether(any()) }
        coVerify(exactly = 6) { api.ask(any()) }
    }
}
