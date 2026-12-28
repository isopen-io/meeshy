package me.meeshy.sdk.outbox

import androidx.room.Room
import androidx.test.core.app.ApplicationProvider
import com.google.common.truth.Truth.assertThat
import com.google.common.truth.Truth.assertWithMessage
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.decodeFromString
import kotlinx.serialization.encodeToString
import me.meeshy.core.database.MeeshyDatabase
import me.meeshy.core.database.entity.ConversationEntity
import me.meeshy.sdk.conversation.ConversationRepository
import me.meeshy.sdk.e2ee.InMemoryEndToEndRegimeLedger
import me.meeshy.sdk.model.ApiConversation
import me.meeshy.sdk.model.ApiConversationLastMessage
import me.meeshy.sdk.net.InMemoryTokenStore
import me.meeshy.sdk.net.MeeshyApi
import me.meeshy.sdk.net.MeeshyConfig
import me.meeshy.sdk.sync.SyncAccountProvider
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.After
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/**
 * #26658 — LE CLAIR NE PART PAS PLUS FACILEMENT PARCE QUE LE MODE SE LIT SEUL. La garde de la file, son lecteur, le dépôt et le
 * cache de production, contre les deux passerelles : celle qui sert `?fields=encryptionMode` et celle qui en refuse le nom.
 * Le verdict est le même, la conversation tenue garde sa ligne, et une lecture qui échoue laisse le clair en file.
 */
@RunWith(RobolectricTestRunner::class)
class OutboxConversationModeOverGatewayTest {

    private val db = Room.inMemoryDatabaseBuilder(ApplicationProvider.getApplicationContext(), MeeshyDatabase::class.java)
        .allowMainThreadQueries()
        .build()
    private val server = MockWebServer().apply { start() }
    private val api = MeeshyApi.create(
        MeeshyConfig(apiBaseUrl = server.url("/api/v1/").toString(), socketUrl = "x"),
        InMemoryTokenStore(),
    ).conversations
    private val outbox = OutboxRepository(db, db.outboxDao())

    @After
    fun tearDown() {
        server.shutdown()
        db.close()
    }

    /** Un compte neuf par cas : un registre qui a appris le bout en bout ne relit plus rien. */
    private inner class Reader {
        val ledger = InMemoryEndToEndRegimeLedger(ACCOUNT)
        private val conversations = ConversationRepository(
            api, db, db.conversationDao(), db.syncMetaDao(), outbox,
            syncAccountProvider = ACCOUNT, endToEndRegimeLedger = ledger,
        )
        val admission = EndToEndOutboxAdmission(
            ledger, db.conversationDao(), db.messageDao(), outbox, RepositoryConversationModeReader(conversations),
        )
    }

    private val held = ApiConversation(
        id = ID,
        type = "group",
        title = "Famille",
        unreadCount = 2,
        lastMessage = ApiConversationLastMessage(id = "m1", content = "Bonjour"),
    )

    private suspend fun hold(conversation: ApiConversation) = db.conversationDao().upsertAll(
        listOf(ConversationEntity(conversation.id, MeeshyApi.json.encodeToString(conversation), updatedAt = 7, cachedAt = 9, unreadCount = 2)),
    )

    private suspend fun row(): ApiConversation? =
        db.conversationDao().find(ID)?.let { MeeshyApi.json.decodeFromString<ApiConversation>(it.payload) }

    private fun answers(status: Int, body: String) =
        server.enqueue(MockResponse().setResponseCode(status).setHeader("Content-Type", "application/json").setBody(body))

    private fun mode(value: String?): String = value?.let { "\"$it\"" } ?: "null"

    private fun servesTheMode(value: String?) = answers(200, """{"success":true,"data":{"id":"$ID","encryptionMode":${mode(value)}}}""")

    private fun refusesTheFieldThenServesWhole(value: String?) {
        answers(400, """{"success":false,"error":"Unknown field(s): encryptionMode","code":"UNKNOWN_FIELD"}""")
        servesWhole(value)
    }

    private fun servesWhole(value: String?) =
        answers(200, """{"success":true,"data":{"id":"$ID","type":"group","title":"Famille","encryptionMode":${mode(value)}}}""")

    private fun fieldsAsked(): List<String?> =
        List(server.requestCount) { requireNotNull(server.takeRequest().requestUrl) }.map { it.queryParameter("fields") }

    private val verdicts = mapOf(
        null to OutboxAdmissionVerdict.ADMIT,
        "server" to OutboxAdmissionVerdict.ADMIT,
        "hybrid" to OutboxAdmissionVerdict.ADMIT,
        "e2ee" to OutboxAdmissionVerdict.WITHHOLD,
        "mls" to OutboxAdmissionVerdict.WITHHOLD,
    )

    @Test
    fun `une conversation tenue ne demande que son mode, et le verdict suit le mode servi`() = runBlocking {
        verdicts.forEach { (served, expected) ->
            hold(held)
            servesTheMode(served)
            assertWithMessage("$served").that(Reader().admission.verdictFor(ID)).isEqualTo(expected)
        }

        assertThat(fieldsAsked()).isEqualTo(List(verdicts.size) { "encryptionMode" })
    }

    @Test
    fun `une passerelle qui refuse le champ rend les memes verdicts par la fiche entiere`() = runBlocking {
        verdicts.forEach { (served, expected) ->
            hold(held)
            refusesTheFieldThenServesWhole(served)
            assertWithMessage("$served").that(Reader().admission.verdictFor(ID)).isEqualTo(expected)
        }

        assertThat(fieldsAsked()).isEqualTo(List(verdicts.size) { listOf("encryptionMode", null) }.flatten())
    }

    @Test
    fun `le mode relu entre dans la ligne tenue, qui garde son titre, son dernier message et son rang`() = runBlocking {
        hold(held)
        servesTheMode("e2ee")

        Reader().admission.verdictFor(ID)

        assertThat(row()).isEqualTo(held.copy(encryptionMode = "e2ee"))
        val entity = requireNotNull(db.conversationDao().find(ID))
        assertThat(listOf(entity.updatedAt, entity.cachedAt, entity.unreadCount.toLong())).containsExactly(7L, 9L, 2L).inOrder()
    }

    @Test
    fun `un mode deja lu clair ne se relit pas au clair suivant, un protocole inconnu reste ferme`() = runBlocking {
        val reader = Reader()
        hold(held)
        servesTheMode(null)
        assertThat(reader.admission.verdictFor(ID)).isEqualTo(OutboxAdmissionVerdict.ADMIT)
        assertThat(reader.admission.verdictFor(ID)).isEqualTo(OutboxAdmissionVerdict.ADMIT)
        assertThat(server.requestCount).isEqualTo(1)

        val cautious = Reader()
        hold(held)
        servesTheMode("mls")
        assertThat(cautious.admission.verdictFor(ID)).isEqualTo(OutboxAdmissionVerdict.WITHHOLD)
        assertThat(cautious.admission.verdictFor(ID)).isEqualTo(OutboxAdmissionVerdict.WITHHOLD)
        assertThat(server.requestCount).isEqualTo(2)
    }

    @Test
    fun `quand la lecture echoue, le clair ne part pas`() = runBlocking {
        val refusals = mapOf(
            (500 to """{"success":false,"code":"INTERNAL_ERROR"}""") to OutboxAdmissionVerdict.WAIT,
            (404 to "404 page not found") to OutboxAdmissionVerdict.WAIT,
            (200 to """{"success":true,"data":{"id":"$ID","encryptionMode":{"mode":"e2ee"}}}""") to OutboxAdmissionVerdict.WAIT,
            (403 to """{"success":false,"code":"FORBIDDEN"}""") to OutboxAdmissionVerdict.UNREACHABLE,
            (404 to """{"success":false,"code":"CONVERSATION_NOT_FOUND"}""") to OutboxAdmissionVerdict.UNREACHABLE,
        )
        refusals.forEach { (answer, expected) ->
            val reader = Reader()
            hold(held)
            answers(answer.first, answer.second)
            assertWithMessage("$answer").that(reader.admission.verdictFor(ID)).isEqualTo(expected)
            assertWithMessage("$answer").that(reader.ledger.isClearConfirmed(ID)).isFalse()
            assertWithMessage("$answer").that(row()).isEqualTo(held)
        }

        assertThat(fieldsAsked()).doesNotContain(null)
    }

    @Test
    fun `le champ refuse puis la fiche en panne, le clair attend`() = runBlocking {
        val reader = Reader()
        hold(held)
        answers(400, """{"success":false,"code":"UNKNOWN_FIELD"}""")
        answers(500, """{"success":false,"code":"INTERNAL_ERROR"}""")

        assertThat(reader.admission.verdictFor(ID)).isEqualTo(OutboxAdmissionVerdict.WAIT)
        assertThat(reader.ledger.isClearConfirmed(ID)).isFalse()
    }

    @Test
    fun `une reponse qui omet le mode ne vaut pas clair, la fiche entiere tranche`() = runBlocking {
        hold(held)
        answers(200, """{"success":true,"data":{"id":"$ID"}}""")
        servesWhole("e2ee")

        assertThat(Reader().admission.verdictFor(ID)).isEqualTo(OutboxAdmissionVerdict.WITHHOLD)
    }

    @Test
    fun `une conversation que l'appareil ne tient pas se lit en entier, une fois, et entre au cache`() = runBlocking {
        servesWhole(null)

        assertThat(Reader().admission.verdictFor(ID)).isEqualTo(OutboxAdmissionVerdict.ADMIT)

        assertThat(fieldsAsked()).containsExactly(null as String?)
        assertThat(row()?.title).isEqualTo("Famille")
    }

    private companion object {
        const val ID = "65f0c0de0000000000000001"
        val ACCOUNT = SyncAccountProvider { "u-moi" }
    }
}
