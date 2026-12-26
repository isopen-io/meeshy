package me.meeshy.sdk.net.api

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.model.agent.AgentReplyLength
import me.meeshy.sdk.model.agent.AgentSettingsChange
import me.meeshy.sdk.model.agent.AgentTone
import me.meeshy.sdk.net.NetworkResult
import me.meeshy.sdk.net.apiCall
import me.meeshy.sdk.net.isNeverRetried
import org.junit.Test

/** Les gestes de `/me/agent` (#24284), tels qu'ils partent : requête capturée derrière le vrai Retrofit. */
class AgentAssistantApiRoutesTest {

    private fun served(granted: String = "true", tone: String = "calm") = RecordingHttp(
        responseBody = """{"success":true,"data":{"available":true,"provider":"openai","granted":$granted,
            "grantedAt":"2026-12-20T08:00:00.000Z","policyVersion":"v1","conversationId":"c1","erased":true,
            "quota":{"limit":30,"remaining":7},
            "settings":{"tone":"$tone","length":"long","language":null,"interests":["cuisine"],"avoid":[]}}}""",
    )

    private fun agent(http: RecordingHttp) = http.serve(AgentAssistantApi::class.java)

    @Test
    fun `reading the state calls me agent and a tone from a later version reads as the default`() = runTest {
        val http = served(tone = "poetic")

        val state = (apiCall { agent(http).state() } as NetworkResult.Success).data

        assertThat(http.only.method).isEqualTo("GET")
        assertThat(http.only.path).isEqualTo("/api/v1/me/agent")
        assertThat(state.granted).isTrue()
        assertThat(state.conversationId).isEqualTo("c1")
        assertThat(state.quota.remaining).isEqualTo(7)
        assertThat(state.settings.tone).isEqualTo(AgentTone.FRIENDLY)
        assertThat(state.settings.length).isEqualTo(AgentReplyLength.LONG)
    }

    @Test
    fun `a consent the app cannot read fails the read`() = runTest {
        listOf("null", "\"maybe\"").forEach { granted ->
            assertThat(apiCall { agent(served(granted = granted)).state() }).isInstanceOf(NetworkResult.Failure::class.java)
        }
    }

    @Test
    fun `turning on and off cite the consent and the version read, nothing else`() = runTest {
        val on = served()
        val off = served(granted = "false")

        agent(on).activate(AgentSwitchBody(granted = true, policyVersion = "v7"))
        agent(off).deactivate(AgentSwitchBody(granted = false, policyVersion = "v7"))

        assertThat(listOf(on, off).map { it.only.method }).containsExactly("PUT", "PUT")
        assertThat(listOf(on, off).map { it.only.path }.distinct()).containsExactly("/api/v1/me/agent")
        assertThat(on.only.body).isEqualTo("""{"granted":true,"policyVersion":"v7"}""")
        assertThat(off.only.body).isEqualTo("""{"granted":false,"policyVersion":"v7"}""")
    }

    @Test
    fun `the language of my message leaves as an explicit null`() = runTest {
        val http = served()

        agent(http).update(AgentSettingsChange.Language(null).body())

        assertThat(http.only.method).isEqualTo("PATCH")
        assertThat(http.only.path).isEqualTo("/api/v1/me/agent/settings")
        assertThat(http.only.body).isEqualTo("""{"language":null}""")
    }

    @Test
    fun `forgetting posts on its own address and reads the state it gets back`() = runTest {
        val http = served()

        val result = apiCall { agent(http).forget() }

        assertThat(http.only.method).isEqualTo("POST")
        assertThat(http.only.path).isEqualTo("/api/v1/me/agent/forget")
        assertThat(result).isInstanceOf(NetworkResult.Success::class.java)
    }

    @Test
    fun `only turning off may be retried by the transport`() = runTest {
        val http = served()
        val api = agent(http)

        api.deactivate(AgentSwitchBody(granted = false, policyVersion = "v1"))
        api.activate(AgentSwitchBody(granted = true, policyVersion = "v1"))
        api.update(AgentSettingsChange.Tone(AgentTone.CALM).body())
        api.forget()

        assertThat(http.requests.map { it.request.isNeverRetried() }).containsExactly(false, true, true, true).inOrder()
    }
}
