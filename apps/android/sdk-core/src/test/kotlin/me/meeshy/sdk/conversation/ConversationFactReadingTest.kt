package me.meeshy.sdk.conversation

import com.google.common.truth.Truth.assertThat
import com.google.common.truth.Truth.assertWithMessage
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.model.ConversationFact
import me.meeshy.sdk.model.ConversationFacts
import me.meeshy.sdk.net.InMemoryTokenStore
import me.meeshy.sdk.net.MeeshyApi
import me.meeshy.sdk.net.MeeshyConfig
import me.meeshy.sdk.net.NetworkResult
import okhttp3.HttpUrl
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.mockwebserver.SocketPolicy
import org.junit.After
import org.junit.Test

/**
 * #26658 — la règle de lecture d'un seul fait, sur l'assemblage HTTP de production et contre les deux passerelles : celle qui
 * sert le champ répond en une lecture légère ; celle qui en refuse le nom (400), ou l'omet, est relue en entier. Aucun autre
 * échec ne coûte une seconde lecture, et il ressort tel quel.
 */
class ConversationFactReadingTest {

    private val server = MockWebServer().apply { start() }
    private val api = MeeshyApi.create(
        MeeshyConfig(apiBaseUrl = server.url("/api/v1/").toString(), socketUrl = "x"),
        InMemoryTokenStore(),
    ).conversations

    @After
    fun tearDown() = server.shutdown()

    private fun answers(status: Int, body: String) =
        server.enqueue(MockResponse().setResponseCode(status).setHeader("Content-Type", "application/json").setBody(body))

    private fun serves(data: String) = answers(200, """{"success":true,"data":$data}""")

    private suspend fun modeOf(id: String = ID): NetworkResult<ConversationFacts> = api.readFact(id, ConversationFact.ENCRYPTION_MODE)

    private fun asked(): List<HttpUrl> = List(server.requestCount) { requireNotNull(server.takeRequest().requestUrl) }

    private fun fieldsAsked(): List<String?> = asked().map { it.queryParameter("fields") }

    @Test
    fun `la passerelle qui sert le champ repond en une seule lecture, nul compris`() = runTest {
        listOf("null" to null, "\"server\"" to "server", "\"e2ee\"" to "e2ee", "\"mls\"" to "mls").forEach { (wire, mode) ->
            serves("""{"id":"$ID","encryptionMode":$wire,"isAnnouncementChannel":false,"slowModeSeconds":0}""")
            val read = modeOf().getOrNull()
            assertWithMessage(wire).that(read?.encryptionMode).isEqualTo(mode)
            assertWithMessage(wire).that(read?.served).containsExactly(ConversationFact.ENCRYPTION_MODE)
        }

        assertThat(fieldsAsked()).containsExactly("encryptionMode", "encryptionMode", "encryptionMode", "encryptionMode")
    }

    @Test
    fun `la passerelle qui refuse le nom du champ est relue en entier, et rend le meme fait`() = runTest {
        answers(400, """{"success":false,"error":"Unknown field(s): encryptionMode","message":"Unknown field(s): encryptionMode","code":"UNKNOWN_FIELD","violations":[{"path":"fields.encryptionMode","message":"Unknown field"}]}""")
        serves(WHOLE)

        assertThat(modeOf().getOrNull()?.encryptionMode).isEqualTo("e2ee")
        val asked = asked()
        assertThat(asked.map { it.encodedPath }.distinct()).containsExactly("/api/v1/conversations/$ID")
        assertThat(asked.map { it.queryParameter("fields") }).containsExactly("encryptionMode", null).inOrder()
    }

    @Test
    fun `une reponse qui omet le champ ne se lit pas en clair, elle est relue en entier`() = runTest {
        serves("""{"id":"$ID"}""")
        serves(WHOLE)

        assertThat(modeOf().getOrNull()?.encryptionMode).isEqualTo("e2ee")
        assertThat(fieldsAsked()).containsExactly("encryptionMode", null).inOrder()
    }

    @Test
    fun `une passerelle qui ignore le parametre sert la fiche entiere, elle suffit`() = runTest {
        serves(WHOLE)

        assertThat(modeOf().getOrNull()?.encryptionMode).isEqualTo("e2ee")
        assertThat(fieldsAsked()).containsExactly("encryptionMode")
    }

    @Test
    fun `une fiche entiere qui tait le champ repond nul, elle ne se redemande pas`() = runTest {
        answers(400, """{"success":false,"code":"UNKNOWN_FIELD"}""")
        serves("""{"id":"$ID","type":"direct"}""")

        val read = modeOf().getOrNull()
        assertThat(read?.encryptionMode).isNull()
        assertThat(read?.served).contains(ConversationFact.ENCRYPTION_MODE)
        assertThat(server.requestCount).isEqualTo(2)
    }

    @Test
    fun `un autre refus est la reponse, tel quel et sans seconde lecture`() = runTest {
        listOf(403 to "FORBIDDEN", 404 to "CONVERSATION_NOT_FOUND", 500 to "INTERNAL_ERROR").forEach { (status, code) ->
            val before = server.requestCount
            answers(status, """{"success":false,"error":"no","code":"$code"}""")
            val failure = modeOf() as NetworkResult.Failure
            assertWithMessage(code).that(failure.error.httpStatus).isEqualTo(status)
            assertWithMessage(code).that(failure.error.code).isEqualTo(code)
            assertWithMessage(code).that(server.requestCount - before).isEqualTo(1)
        }
    }

    @Test
    fun `une panne pendant la relecture entiere reste une panne, jamais un mode nul`() = runTest {
        answers(400, """{"success":false,"code":"UNKNOWN_FIELD"}""")
        answers(500, """{"success":false,"code":"INTERNAL_ERROR"}""")

        assertThat((modeOf() as NetworkResult.Failure).error.httpStatus).isEqualTo(500)
    }

    @Test
    fun `une connexion coupee est un echec sans statut, sans fiche entiere`() = runTest {
        repeat(CUTS) { server.enqueue(MockResponse().setSocketPolicy(SocketPolicy.DISCONNECT_AFTER_REQUEST)) }

        val failure = modeOf() as NetworkResult.Failure
        assertThat(failure.error.httpStatus).isNull()
        assertThat(fieldsAsked()).doesNotContain(null)
    }

    private companion object {
        const val ID = "65f0c0de0000000000000001"
        const val CUTS = 4
        const val WHOLE = """{"id":"$ID","type":"group","title":"Famille","encryptionMode":"e2ee","isActive":true,"participants":[{"id":"p1","userId":"u1"}]}"""
    }
}
