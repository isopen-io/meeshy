package me.meeshy.sdk.conversation

import com.google.common.truth.Truth.assertThat
import io.mockk.coEvery
import io.mockk.coVerify
import io.mockk.mockk
import java.io.IOException
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.model.ApiConversation
import me.meeshy.sdk.model.ApiResponse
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

    private fun serves(fields: String?, openCommunity: Boolean?) =
        coEvery { api.getById("c1", fields) } returns ApiResponse(success = true, data = ApiConversation(id = "c1", openCommunity = openCommunity))

    private fun refuses(status: Int) =
        coEvery { api.getById("c1", FIELD) } throws
            HttpException(Response.error<Any>(status, """{"success":false,"error":"no","code":"UNKNOWN_FIELD"}""".toResponseBody()))

    private suspend fun read() = (repository().isInOpenCommunity("c1") as? NetworkResult.Success)?.data

    @Test
    fun `seul le champ est demande`() = runTest {
        serves(FIELD, openCommunity = true)

        assertThat(read()).isTrue()
        coVerify(exactly = 1) { api.getById("c1", FIELD) }
        coVerify(exactly = 0) { api.getById("c1", null) }
    }

    @Test
    fun `une passerelle qui refuse le nom du champ est relue en entier`() = runTest {
        refuses(status = 400)
        serves(null, openCommunity = true)

        assertThat(read()).isTrue()
    }

    @Test
    fun `une fiche qui tait l'ouverture repond non, elle ne se redemande pas`() = runTest {
        refuses(status = 400)
        serves(null, openCommunity = null)

        assertThat(read()).isFalse()
    }

    @Test
    fun `hors ligne ou serveur en panne, aucune seconde lecture ne part`() = runTest {
        coEvery { api.getById("c1", FIELD) } throws IOException("offline")
        assertThat(read()).isNull()

        refuses(status = 503)
        assertThat(read()).isNull()

        coVerify(exactly = 0) { api.getById("c1", null) }
    }

    private companion object {
        const val FIELD = "openCommunity"
    }
}
