package me.meeshy.sdk.conversation

import com.google.common.truth.Truth.assertThat
import io.mockk.coEvery
import io.mockk.coVerify
import io.mockk.mockk
import java.io.IOException
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.model.ApiConversation
import me.meeshy.sdk.model.ApiResponse
import me.meeshy.sdk.model.ConversationFact
import me.meeshy.sdk.model.ConversationFacts
import me.meeshy.sdk.net.NetworkResult
import me.meeshy.sdk.net.api.ConversationApi
import okhttp3.ResponseBody.Companion.toResponseBody
import org.junit.Test
import retrofit2.HttpException
import retrofit2.Response

/** #26658 — « @ » dans un salon de communauté lit un booléen, plus la fiche et ses cent participants. */
class ConversationOpenCommunityReadTest {

    private val api = mockk<ConversationApi>()

    private fun repository() = ConversationRepository(
        api,
        mockk(relaxed = true),
        mockk(relaxed = true),
        mockk(relaxed = true),
        mockk(relaxed = true),
    )

    private fun servesAlone(openCommunity: Boolean?) =
        coEvery { api.facts("c1", FIELD) } returns ApiResponse(
            success = true,
            data = ConversationFacts(null, null, null, openCommunity, served = setOf(ConversationFact.OPEN_COMMUNITY)),
        )

    private fun servesWhole(openCommunity: Boolean?) =
        coEvery { api.getById("c1") } returns ApiResponse(success = true, data = ApiConversation(id = "c1", openCommunity = openCommunity))

    private fun refuses(status: Int) =
        coEvery { api.facts("c1", FIELD) } throws
            HttpException(Response.error<Any>(status, """{"success":false,"error":"no","code":"UNKNOWN_FIELD"}""".toResponseBody()))

    private suspend fun read() = (repository().isInOpenCommunity("c1") as? NetworkResult.Success)?.data

    @Test
    fun `seul le champ est demande`() = runTest {
        servesAlone(openCommunity = true)

        assertThat(read()).isTrue()
        coVerify(exactly = 1) { api.facts("c1", FIELD) }
        coVerify(exactly = 0) { api.getById(any()) }
    }

    @Test
    fun `une passerelle qui refuse le nom du champ est relue en entier`() = runTest {
        refuses(status = 400)
        servesWhole(openCommunity = true)

        assertThat(read()).isTrue()
    }

    @Test
    fun `une fiche qui tait l'ouverture repond non, elle ne se redemande pas`() = runTest {
        refuses(status = 400)
        servesWhole(openCommunity = null)

        assertThat(read()).isFalse()
    }

    @Test
    fun `hors ligne ou serveur en panne, aucune seconde lecture ne part`() = runTest {
        coEvery { api.facts("c1", FIELD) } throws IOException("offline")
        assertThat(read()).isNull()

        refuses(status = 503)
        assertThat(read()).isNull()

        coVerify(exactly = 0) { api.getById(any()) }
    }

    private companion object {
        const val FIELD = "openCommunity"
    }
}
