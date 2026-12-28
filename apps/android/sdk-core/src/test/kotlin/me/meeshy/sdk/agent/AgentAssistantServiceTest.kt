package me.meeshy.sdk.agent

import com.google.common.truth.Truth.assertThat
import java.io.IOException
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.JsonObject
import me.meeshy.sdk.model.ApiResponse
import me.meeshy.sdk.model.agent.AgentAssistantState
import me.meeshy.sdk.model.agent.AgentGestureOutcome
import me.meeshy.sdk.model.agent.AgentQuota
import me.meeshy.sdk.model.agent.AgentSettings
import me.meeshy.sdk.model.agent.AgentSettingsChange
import me.meeshy.sdk.model.agent.AgentTone
import me.meeshy.sdk.net.api.AgentAssistantApi
import me.meeshy.sdk.net.api.AgentSwitchBody
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.ResponseBody.Companion.toResponseBody
import org.junit.Test
import retrofit2.HttpException
import retrofit2.Response

/** Les refus de `/me/agent` se lisent par leur code, jamais par leur phrase (#24284). */
class AgentAssistantServiceTest {

    private val on = AgentAssistantState(
        available = true, provider = "openai", granted = true, policyVersion = "v1", conversationId = "c1",
        quota = AgentQuota(limit = 30, remaining = 30), settings = AgentSettings.DEFAULTS,
    )

    /** Le transport : rend [answer] à chaque appel, ou lève ce qu'elle lève, et garde ce qui est parti. */
    private class FakeApi(private val answer: () -> AgentAssistantState) : AgentAssistantApi {
        val sent = mutableListOf<String>()

        private fun reply(call: String): ApiResponse<AgentAssistantState> {
            sent += call
            return ApiResponse(success = true, data = answer())
        }

        override suspend fun state() = reply("state")
        override suspend fun activate(body: AgentSwitchBody) = reply("activate $body")
        override suspend fun deactivate(body: AgentSwitchBody) = reply("deactivate $body")
        override suspend fun update(body: JsonObject) = reply("update $body")
        override suspend fun forget() = reply("forget")
    }

    private fun refusal(status: Int, code: String? = null) = HttpException(
        Response.error<Any>(
            status,
            """{"success":false,"error":"refus"${code?.let { ",\"code\":\"$it\"" }.orEmpty()}}""".toResponseBody("application/json".toMediaType()),
        ),
    )

    @Test
    fun `each gesture leaves on its own address and brings the served state back`() = runTest {
        val api = FakeApi { on }
        val service = AgentAssistantService(api)

        assertThat(service.state()).isEqualTo(on)
        val outcomes = listOf(
            service.activate("v7"),
            service.deactivate("v7"),
            service.update(AgentSettingsChange.Tone(AgentTone.FUNNY)),
            service.update(AgentSettingsChange.Language(null)),
            service.forgetExchange(),
        )

        assertThat(outcomes.distinct()).containsExactly(AgentGestureOutcome.Saved(on))
        assertThat(api.sent).containsExactly(
            "state",
            "activate ${AgentSwitchBody(granted = true, policyVersion = "v7")}",
            "deactivate ${AgentSwitchBody(granted = false, policyVersion = "v7")}",
            """update {"tone":"funny"}""",
            """update {"language":null}""",
            "forget",
        ).inOrder()
    }

    @Test
    fun `each refusal is read by its code`() = runTest {
        val expected = listOf<Pair<() -> Exception, AgentGestureOutcome>>(
            { refusal(409, "CONSENT_POLICY_VERSION_MISMATCH") } to AgentGestureOutcome.PolicyChanged,
            { refusal(409, "AGENT_BUSY") } to AgentGestureOutcome.Busy,
            { refusal(503, "AGENT_UNAVAILABLE") } to AgentGestureOutcome.Unavailable,
            { refusal(429) } to AgentGestureOutcome.TooManyRequests,
            { refusal(400, "VALIDATION_ERROR") } to AgentGestureOutcome.Failed,
            { refusal(500, "AGENT_ERROR") } to AgentGestureOutcome.Failed,
            { IOException("coupure") } to AgentGestureOutcome.Failed,
        )

        expected.forEach { (refused, outcome) ->
            val service = AgentAssistantService(FakeApi { throw refused() })
            assertThat(service.activate("v1")).isEqualTo(outcome)
            assertThat(service.deactivate("v1")).isEqualTo(outcome)
            assertThat(service.update(AgentSettingsChange.Tone(AgentTone.CALM))).isEqualTo(outcome)
            assertThat(service.forgetExchange()).isEqualTo(outcome)
        }
    }

    @Test
    fun `a state that cannot be read is no state`() = runTest {
        assertThat(AgentAssistantService(FakeApi { throw refusal(500) }).state()).isNull()
        assertThat(AgentAssistantService(FakeApi { throw IOException("coupure") }).state()).isNull()
    }

    @Test
    fun `a cancelled call stays cancelled`() = runTest {
        val service = AgentAssistantService(FakeApi { throw CancellationException("parti") })

        assertThat(runCatching { service.activate("v1") }.exceptionOrNull()).isInstanceOf(CancellationException::class.java)
    }
}
