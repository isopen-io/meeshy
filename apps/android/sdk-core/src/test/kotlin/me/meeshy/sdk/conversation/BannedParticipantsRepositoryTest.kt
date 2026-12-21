package me.meeshy.sdk.conversation

import com.google.common.truth.Truth.assertThat
import io.mockk.coEvery
import io.mockk.coVerify
import io.mockk.mockk
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.Json
import me.meeshy.sdk.model.ApiResponse
import me.meeshy.sdk.model.MembershipWithheld
import me.meeshy.sdk.net.NetworkResult
import me.meeshy.sdk.net.api.ConversationChatRestApi
import org.junit.Test

/** #23697 — la liste des bannis et la levée passent par `ConversationChatRestApi`, décodées ligne par ligne. */
class BannedParticipantsRepositoryTest {

    private val api = mockk<ConversationChatRestApi>()
    private val repository = BannedParticipantsRepository(api)

    @Test
    fun `the served banned list is decoded row by row`() = runTest {
        coEvery { api.bannedParticipants("c1") } returns ApiResponse(
            success = true,
            data = Json.parseToJsonElement("""[{"participantId":"p1","displayName":"Ana","canLift":true},{"displayName":"sans ligne"}]"""),
        )

        val result = repository.list("c1")

        assertThat((result as NetworkResult.Success).data.map { it.participantId }).containsExactly("p1")
    }

    @Test
    fun `a lift is sent on the participant row and its withheld cause is read`() = runTest {
        coEvery { api.unban("c1", "p1") } returns ApiResponse(
            success = true,
            data = Json.parseToJsonElement("""{"participantId":"p1","membershipRestored":false,"membershipWithheld":{"code":"CONVERSATION_CLOSED","message":"closed"}}"""),
        )

        val result = repository.lift("c1", "p1")

        coVerify(exactly = 1) { api.unban("c1", "p1") }
        assertThat((result as NetworkResult.Success).data.withheldCause).isEqualTo(MembershipWithheld("CONVERSATION_CLOSED", "closed"))
    }

    @Test
    fun `a refused read stays a failure`() = runTest {
        coEvery { api.bannedParticipants("c1") } returns ApiResponse(success = false, error = "forbidden", code = "HTTP_403")

        assertThat(repository.list("c1")).isInstanceOf(NetworkResult.Failure::class.java)
    }
}
