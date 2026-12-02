package me.meeshy.sdk.game

import com.google.common.truth.Truth.assertThat
import io.mockk.coEvery
import io.mockk.coVerify
import io.mockk.mockk
import java.io.IOException
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import me.meeshy.sdk.model.ApiResponse
import me.meeshy.sdk.model.game.GroupChallengeChooseRequest
import me.meeshy.sdk.model.game.GroupChallengeOffer
import me.meeshy.sdk.model.game.GroupChallengeRefusal
import me.meeshy.sdk.model.game.GroupChallengeWeek
import me.meeshy.sdk.net.api.GameApi
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.ResponseBody.Companion.toResponseBody
import org.junit.Test
import retrofit2.Response

/** Le défi de groupe sur Android (#21074) : iso de `GameGroupChallengeServiceTests` (iOS, #21073). */
class GameGroupChallengeServiceTest {

    private val api = mockk<GameApi>()
    private val service: GameGroupChallengeServiceProviding = DefaultGameService(api)

    private val conversationId = "6650a1b2c3d4e5f601234567"
    private val voice = GroupChallengeOffer(key = "group-voice", partTarget = 3, commonTarget = 9)
    private val servedWeek =
        """{"weekKey":"2026-11-30","eligible":true,"proposals":[{"key":"group-voice","partTarget":3,"commonTarget":9}],"chosen":null}"""

    private fun ok(json: String) = Response.success(ApiResponse<JsonElement>(success = true, data = Json.parseToJsonElement(json)))

    private fun error(status: Int, body: String) =
        Response.error<ApiResponse<JsonElement>>(status, body.toResponseBody("application/json".toMediaType()))

    @Test
    fun `la semaine servie se lit`() = runTest {
        coEvery { api.groupChallengeWeek(conversationId) } returns ok(servedWeek)

        assertThat(service.fetchGroupChallengeWeek(conversationId)).isEqualTo(
            GroupChallengeOutcome.Done(GroupChallengeWeek("2026-11-30", eligible = true, proposals = listOf(voice), chosen = null)),
        )
    }

    @Test
    fun `le choix part avec son intention et rend la semaine servie`() = runTest {
        val chosen = """{"weekKey":"2026-11-30","eligible":true,"proposals":[],"chosen":{"key":"group-voice","partTarget":3,"commonTarget":9}}"""
        coEvery { api.chooseGroupChallenge(conversationId, GroupChallengeChooseRequest("req-defi-0001", "group-voice")) } returns ok(chosen)

        val outcome = service.chooseGroupChallenge(conversationId, "group-voice", "req-defi-0001")

        assertThat((outcome as GroupChallengeOutcome.Done).week.chosen).isEqualTo(voice)
        coVerify(exactly = 1) { api.chooseGroupChallenge(conversationId, GroupChallengeChooseRequest("req-defi-0001", "group-voice")) }
    }

    @Test
    fun `un refus dit sa raison, lue sous details`() = runTest {
        coEvery { api.chooseGroupChallenge(any(), any()) } returns
            error(409, """{"success":false,"error":"GROUP_CHALLENGE_NOT_ALLOWED","code":"GROUP_CHALLENGE_NOT_ALLOWED","details":{"reason":"already-chosen"}}""")

        assertThat(service.chooseGroupChallenge(conversationId, "group-voice", "req-defi-0002"))
            .isEqualTo(GroupChallengeOutcome.Refused(GroupChallengeRefusal.ALREADY_CHOSEN))
    }

    @Test
    fun `un serveur anterieur sans la route tait la section, un 500 est un echec`() = runTest {
        coEvery { api.groupChallengeWeek(any()) } returns error(404, "{}")
        assertThat(service.fetchGroupChallengeWeek(conversationId)).isEqualTo(GroupChallengeOutcome.Unavailable)

        coEvery { api.groupChallengeWeek(any()) } returns error(500, """{"success":false,"error":"x"}""")
        assertThat(service.fetchGroupChallengeWeek(conversationId)).isEqualTo(GroupChallengeOutcome.Failed)
    }

    @Test
    fun `une coupure dit hors ligne et une reponse illisible n'invente rien`() = runTest {
        coEvery { api.groupChallengeWeek(any()) } throws IOException("coupure")
        assertThat(service.fetchGroupChallengeWeek(conversationId)).isEqualTo(GroupChallengeOutcome.Offline)

        coEvery { api.groupChallengeWeek(any()) } returns ok("""{"eligible":true}""")
        assertThat(service.fetchGroupChallengeWeek(conversationId)).isEqualTo(GroupChallengeOutcome.Failed)
    }

    @Test
    fun `un identifiant qu'on ne met pas dans un chemin ne part pas`() = runTest {
        assertThat(service.fetchGroupChallengeWeek("../me")).isEqualTo(GroupChallengeOutcome.Failed)
        coVerify(exactly = 0) { api.groupChallengeWeek(any()) }
    }
}
