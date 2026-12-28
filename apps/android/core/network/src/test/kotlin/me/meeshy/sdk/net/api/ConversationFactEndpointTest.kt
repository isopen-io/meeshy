package me.meeshy.sdk.net.api

import com.google.common.truth.Truth.assertThat
import com.google.common.truth.Truth.assertWithMessage
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.model.ApiConversation
import me.meeshy.sdk.model.ConversationFact
import me.meeshy.sdk.model.ConversationFacts
import me.meeshy.sdk.net.JsonConverterFactory
import me.meeshy.sdk.net.MeeshyApi
import me.meeshy.sdk.net.NetworkResult
import me.meeshy.sdk.net.apiCall
import okhttp3.HttpUrl
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Protocol
import okhttp3.Response
import okhttp3.ResponseBody.Companion.toResponseBody
import org.junit.Test
import retrofit2.Retrofit
import java.io.File

/**
 * #26658 — un seul fait d'une conversation sur le fil : l'adresse qui part et ce que la réponse porte vraiment. Les corps sont
 * ceux que la passerelle a rendus à `GET /conversations/:id?fields=<fait>` (`isAnnouncementChannel` et `slowModeSeconds`
 * accompagnent toujours la réponse).
 */
class ConversationFactEndpointTest {

    private val asked = mutableListOf<HttpUrl>()

    private fun apiServing(data: String): ConversationApi {
        val client = OkHttpClient.Builder().addInterceptor { chain ->
            asked += chain.request().url
            Response.Builder()
                .request(chain.request())
                .protocol(Protocol.HTTP_1_1)
                .code(200)
                .message("OK")
                .body("""{"success":true,"data":$data}""".toResponseBody(JSON))
                .build()
        }.build()
        return Retrofit.Builder()
            .baseUrl("https://gate.example.test/api/v1/")
            .client(client)
            .addConverterFactory(JsonConverterFactory(MeeshyApi.json, JSON))
            .build()
            .create(ConversationApi::class.java)
    }

    private suspend fun read(fact: ConversationFact, data: String): NetworkResult<ConversationFacts> =
        apiCall { apiServing(data).facts(ID, fact.wireName) }

    private suspend fun served(fact: ConversationFact, data: String): ConversationFacts = requireNotNull(read(fact, data).getOrNull())

    @Test
    fun `la requete porte le seul champ demande, la fiche entiere n'en porte aucun`() = runTest {
        ConversationFact.entries.forEach { read(it, """{"id":"$ID"}""") }
        apiServing("""{"id":"$ID"}""").getById(ID)

        assertThat(asked.map { it.encodedPath }.distinct()).containsExactly("/api/v1/conversations/$ID")
        assertThat(asked.map { it.queryParameter("fields") })
            .containsExactly("type", "encryptionMode", "isActive", "openCommunity", null).inOrder()
    }

    /**
     * Un nom que la passerelle ne connaît pas rend 400, et la relecture entière le cacherait : l'app marcherait, en payant deux
     * lectures au lieu d'une. La liste fermée de la route tranche.
     */
    @Test
    fun `chaque fait demande est un champ que la passerelle sert sous ce nom`() {
        val route = File(RepositoryRoot.containing(DETAIL_ROUTE), DETAIL_ROUTE).readText()
        val declared = route.substringAfter("export const CONVERSATION_DETAIL_SERVED_FIELDS = [", "").substringBefore("] as const", "")
        val served = Regex("""'(\w+)'""").findAll(declared.replace(Regex("//.*"), "")).map { it.groupValues[1] }.toSet()

        assertWithMessage("la liste fermée de $DETAIL_ROUTE").that(served.size).isAtLeast(20)
        assertThat(served).containsAtLeastElementsIn(ConversationFact.entries.map { it.wireName })
    }

    @Test
    fun `un mode servi nul est une reponse, un mode absent n'en est pas une`() = runTest {
        val clear = served(ConversationFact.ENCRYPTION_MODE, """{"id":"$ID","encryptionMode":null,$ALONGSIDE}""")
        val silent = served(ConversationFact.ENCRYPTION_MODE, """{"id":"$ID",$ALONGSIDE}""")

        assertThat(clear.encryptionMode).isNull()
        assertThat(clear.served).containsExactly(ConversationFact.ENCRYPTION_MODE)
        assertThat(silent.encryptionMode).isNull()
        assertThat(silent.served).isEmpty()
    }

    @Test
    fun `chaque fait servi arrive avec sa valeur`() = runTest {
        assertThat(served(ConversationFact.ENCRYPTION_MODE, """{"id":"$ID","encryptionMode":"e2ee",$ALONGSIDE}""").encryptionMode).isEqualTo("e2ee")
        assertThat(served(ConversationFact.IS_ACTIVE, """{"id":"$ID","isActive":false,$ALONGSIDE}""").isActive).isFalse()
        assertThat(served(ConversationFact.TYPE, """{"id":"$ID","type":"group",$ALONGSIDE}""").type).isEqualTo("group")
        assertThat(served(ConversationFact.OPEN_COMMUNITY, """{"id":"$ID","openCommunity":true,$ALONGSIDE}""").openCommunity).isTrue()
    }

    /** Lu `null`, un mode illisible passerait pour une conversation en clair. */
    @Test
    fun `un mode du mauvais type ou des faits qui ne sont pas un objet echouent, ils ne se lisent jamais en clair`() = runTest {
        listOf("""{"id":"$ID","encryptionMode":{"mode":"e2ee"}}""", """{"id":"$ID","encryptionMode":["e2ee"]}""", """["e2ee"]""", "\"e2ee\"").forEach {
            assertWithMessage(it).that(read(ConversationFact.ENCRYPTION_MODE, it)).isInstanceOf(NetworkResult.Failure::class.java)
        }
    }

    @Test
    fun `une fiche entiere repond a tous les faits, meme par un silence`() {
        val facts = ConversationFacts(ApiConversation(id = ID, type = "group", encryptionMode = null, isActive = true))

        assertThat(facts.served).containsExactlyElementsIn(ConversationFact.entries)
        assertThat(facts).isEqualTo(
            ConversationFacts(type = "group", encryptionMode = null, isActive = true, openCommunity = null, served = ConversationFact.entries.toSet()),
        )
    }

    private companion object {
        const val ID = "65f0c0de0000000000000001"
        const val DETAIL_ROUTE = "services/gateway/src/routes/conversations/core-detail.ts"
        const val ALONGSIDE = """"isAnnouncementChannel":false,"slowModeSeconds":0"""
        val JSON = "application/json".toMediaType()
    }
}
