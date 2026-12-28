package me.meeshy.sdk.call

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.model.call.CallResumePolicy
import me.meeshy.sdk.net.InMemoryTokenStore
import me.meeshy.sdk.net.MeeshyApi
import me.meeshy.sdk.net.MeeshyConfig
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.After
import org.junit.Test
import retrofit2.HttpException

/**
 * #26649 — au lancement, « aucun appel à reprendre » se demande en RÉPONSE : la relecture part en
 * `GET /calls/active?absence=ok`.
 *
 * L'assemblage HTTP de production devant un serveur local, sur les corps que la route de la passerelle sérialise pour cette
 * requête (handler et schéma de réponse réels, base simulée) : `none` par la passerelle qui honore la demande (200,
 * `data: null`), `none.older` par celle d'avant, qui ignore le paramètre et garde son 404 `NO_ACTIVE_CALL`, `live` par les
 * deux, au même octet.
 */
class OwnActiveCallAbsenceTest {

    private val server = MockWebServer().apply { start() }
    private val api = MeeshyApi.create(MeeshyConfig(apiBaseUrl = server.url("/api/v1/").toString(), socketUrl = "x"), InMemoryTokenStore()) {}
    private val calls = ActiveCallRepository(api.activeCall)

    @After
    fun tearDown() = server.shutdown()

    private fun gatewayAnswers(status: Int, body: String) {
        val served = requireNotNull(javaClass.classLoader?.getResourceAsStream("calls-active/$body.json")) { body }.use { it.readBytes().decodeToString() }
        server.enqueue(MockResponse().setResponseCode(status).setHeader("Content-Type", "application/json; charset=utf-8").setBody(served))
    }

    private fun asked(reads: Int): List<String> = List(reads) { server.takeRequest() }.map { "${it.method} ${it.path}" }

    @Test
    fun `aucun appel a reprendre se demande en reponse, et un 200 sans donnee le dit`() = runTest {
        gatewayAnswers(200, "none")
        gatewayAnswers(200, "none")

        val answer = api.activeCall.activeCall()
        val own = calls.ownActiveCall()

        assertThat(asked(reads = 2)).containsExactly(OWN_CALL_READ, OWN_CALL_READ)
        assertThat(answer.success).isTrue()
        assertThat(answer.data).isNull()
        assertThat(own).isNull()
        assertThat(server.requestCount).isEqualTo(2)
    }

    @Test
    fun `une passerelle plus ancienne garde son 404, lu aucun appel sans seconde requete`() = runTest {
        gatewayAnswers(404, "none.older")
        gatewayAnswers(404, "none.older")

        val refusal = runCatching { api.activeCall.activeCall() }.exceptionOrNull()
        val own = calls.ownActiveCall()

        assertThat(asked(reads = 2)).containsExactly(OWN_CALL_READ, OWN_CALL_READ)
        assertThat((refusal as? HttpException)?.code()).isEqualTo(404)
        assertThat(own).isNull()
        assertThat(server.requestCount).isEqualTo(2)
    }

    @Test
    fun `un appel servi se decode et reste a reprendre`() = runTest {
        gatewayAnswers(200, "live")

        val own = requireNotNull(calls.ownActiveCall())

        assertThat(asked(reads = 1)).containsExactly(OWN_CALL_READ)
        assertThat(own.id).isEqualTo(CALL)
        assertThat(own.conversationId).isEqualTo(CONVERSATION)
        assertThat(own.isVideo).isTrue()
        assertThat(own.participants.map { it.userId to it.isMuted }).containsExactly(PEER to false, READER to true).inOrder()
        assertThat(own.remoteParticipant(READER)?.user?.displayName).isEqualTo("Awa")
        assertThat(CallResumePolicy.shouldResumeOnLaunch(own, READER)).isTrue()
    }

    private companion object {
        const val OWN_CALL_READ = "GET /api/v1/calls/active?absence=ok"
        const val CALL = "507f1f77bcf86cd799439401"
        const val CONVERSATION = "507f1f77bcf86cd799439101"
        const val READER = "507f1f77bcf86cd799439166"
        const val PEER = "507f1f77bcf86cd799439155"
    }
}
