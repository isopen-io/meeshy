package me.meeshy.sdk.conversation

import androidx.room.Room
import androidx.test.core.app.ApplicationProvider
import com.google.common.truth.Truth.assertThat
import io.mockk.mockk
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.decodeFromString
import kotlinx.serialization.encodeToString
import me.meeshy.core.database.MeeshyDatabase
import me.meeshy.core.database.dao.SearchIndexDao
import me.meeshy.core.database.entity.ConversationEntity
import me.meeshy.sdk.cache.CacheClock
import me.meeshy.sdk.e2ee.InMemoryEndToEndRegimeLedger
import me.meeshy.sdk.model.ApiConversation
import me.meeshy.sdk.model.ApiConversationLastMessage
import me.meeshy.sdk.net.MeeshyApi
import me.meeshy.sdk.net.api.ConversationApi
import me.meeshy.sdk.search.LocalSearchIndex
import me.meeshy.sdk.sync.SyncAccountProvider
import org.junit.After
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/**
 * #12956 — UNE CONVERSATION VUE CHIFFRÉE DE BOUT EN BOUT RESTE FERMÉE AU CLAIR sur l'Android
 * natif : la ligne Room garde le mode e2ee quoi que la passerelle serve ensuite, le composeur, le
 * transfert, le partage et les stories la tiennent fermée (`ChatUiState.isEndToEnd`,
 * `mayCurrentUserWrite`), et l'outbox n'y laisse partir aucun clair.
 */
@RunWith(RobolectricTestRunner::class)
class ConversationCacheSourceEndToEndTest {

    private lateinit var db: MeeshyDatabase
    private val account = SyncAccountProvider { "u-moi" }
    private val ledger = InMemoryEndToEndRegimeLedger(account)

    @Before
    fun setUp() {
        db = Room.inMemoryDatabaseBuilder(ApplicationProvider.getApplicationContext(), MeeshyDatabase::class.java)
            .allowMainThreadQueries()
            .build()
    }

    @After
    fun tearDown() = db.close()

    private val clock = object : CacheClock {
        override fun nowMillis() = 1_700_000_000_000L
    }

    private fun source() = ConversationCacheSource(
        database = db,
        conversationDao = db.conversationDao(),
        syncMetaDao = db.syncMetaDao(),
        conversationApi = mockk<ConversationApi>(),
        clock = clock,
        searchIndex = LocalSearchIndex(SearchIndexDao(db)),
        accountProvider = account,
        endToEnd = ledger,
    )

    private suspend fun cachedMode(id: String): String? =
        db.conversationDao().find(id)?.payload?.let { MeeshyApi.json.decodeFromString<ApiConversation>(it).encryptionMode }

    @Test
    fun `servie e2ee puis sans mode, la ligne garde le mode e2ee`() = runTest {
        source().remember(ApiConversation(id = "c1", encryptionMode = "e2ee"))
        source().remember(ApiConversation(id = "c1", encryptionMode = null))

        assertThat(cachedMode("c1")).isEqualTo("e2ee")
        assertThat(ledger.isSealed("c1")).isTrue()
    }

    @Test
    fun `servie sans mode par la passerelle, la conversation est confirmee claire, servie e2ee, jamais`() = runTest {
        source().rememberServed(ApiConversation(id = "c-clear", encryptionMode = null))
        source().rememberServed(ApiConversation(id = "c-sealed", encryptionMode = "e2ee"))

        assertThat(ledger.isClearConfirmed("c-clear")).isTrue()
        assertThat(ledger.isClearConfirmed("c-sealed")).isFalse()
        assertThat(ledger.isClearConfirmed("c-jamais-servie")).isFalse()
    }

    @Test
    fun `une conversation remise sans venir de la passerelle (copie du cache, objet construit) n'est jamais confirmee claire`() = runTest {
        source().remember(ApiConversation(id = "c-copie", encryptionMode = null))

        assertThat(ledger.isClearConfirmed("c-copie")).isFalse()
        assertThat(cachedMode("c-copie")).isNull()
    }

    private suspend fun cached(id: String): ApiConversation =
        MeeshyApi.json.decodeFromString(requireNotNull(db.conversationDao().find(id)).payload)

    private fun famille(mode: String?) = ApiConversation(
        id = "c-mode",
        type = "group",
        title = "Famille",
        encryptionMode = mode,
        unreadCount = 3,
        lastMessage = ApiConversationLastMessage(id = "m1", content = "Bonjour"),
    )

    @Test
    fun `#26658 le mode servi seul entre dans la ligne, qui garde son titre, son dernier message, son rang et ses non lus`() = runTest {
        source().remember(famille(mode = null))
        val before = requireNotNull(db.conversationDao().find("c-mode"))

        source().rememberServedMode("c-mode", "e2ee")

        val after = requireNotNull(db.conversationDao().find("c-mode"))
        assertThat(cached("c-mode")).isEqualTo(MeeshyApi.json.decodeFromString<ApiConversation>(before.payload).copy(encryptionMode = "e2ee"))
        assertThat(cached("c-mode").lastMessage?.content).isEqualTo("Bonjour")
        assertThat(after.copy(payload = before.payload)).isEqualTo(before)
        assertThat(ledger.isSealed("c-mode")).isTrue()
        assertThat(ledger.isClearConfirmed("c-mode")).isFalse()
    }

    @Test
    fun `#26658 un mode servi nul ou lisible confirme la conversation claire`() = runTest {
        listOf(null, "server", "hybrid").forEachIndexed { rank, mode ->
            source().remember(ApiConversation(id = "c-clear-$rank"))

            source().rememberServedMode("c-clear-$rank", mode)

            assertThat(ledger.isClearConfirmed("c-clear-$rank")).isTrue()
            assertThat(cachedMode("c-clear-$rank")).isEqualTo(mode)
        }
    }

    @Test
    fun `#26658 une conversation vue chiffree le reste, quoi que serve ensuite son mode seul`() = runTest {
        source().remember(famille(mode = "e2ee"))

        source().rememberServedMode("c-mode", null)
        source().rememberServedMode("c-mode", "server")

        assertThat(cachedMode("c-mode")).isEqualTo("e2ee")
        assertThat(ledger.isClearConfirmed("c-mode")).isFalse()
    }

    /** Sans ligne pour porter un protocole inconnu, « confirmée claire » laisserait partir le clair au prochain envoi. */
    @Test
    fun `#26658 une conversation absente du cache n'y entre pas et n'est jamais confirmee claire, mais son bout en bout s'apprend`() = runTest {
        source().rememberServedMode("c-inconnue", "mls")
        source().rememberServedMode("c-nulle", null)
        source().rememberServedMode("c-scellee", "e2ee")

        listOf("c-inconnue", "c-nulle", "c-scellee").forEach {
            assertThat(db.conversationDao().find(it)).isNull()
            assertThat(ledger.isClearConfirmed(it)).isFalse()
        }
        assertThat(ledger.isSealed("c-scellee")).isTrue()
    }

    @Test
    fun `apprise par le registre, une rétrogradation vers server est ignorée`() = runTest {
        ledger.learn("c2")
        source().remember(ApiConversation(id = "c2", encryptionMode = "server"))

        assertThat(cachedMode("c2")).isEqualTo("e2ee")
    }

    @Test
    fun `une ligne e2ee rangée avant le registre est apprise, et ne se rétrograde pas`() = runTest {
        db.conversationDao().upsertAll(
            listOf(ConversationEntity("c3", MeeshyApi.json.encodeToString(ApiConversation(id = "c3", encryptionMode = "e2ee")), 1L, 1L, 0)),
        )
        source().remember(ApiConversation(id = "c3", encryptionMode = null))

        assertThat(cachedMode("c3")).isEqualTo("e2ee")
    }

    @Test
    fun `une conversation jamais vue e2ee passe telle que servie`() = runTest {
        source().remember(ApiConversation(id = "c4", encryptionMode = "server"))

        assertThat(cachedMode("c4")).isEqualTo("server")
        assertThat(ledger.isSealed("c4")).isFalse()
    }

    @Test
    fun `apprise par le temps réel, la ligne Room ferme le fil ouvert à l'instant`() = runTest {
        source().remember(ApiConversation(id = "c5", encryptionMode = null))

        EndToEndRegimeKeeper(ledger, db).learn("c5")

        assertThat(cachedMode("c5")).isEqualTo("e2ee")
        assertThat(ledger.isSealed("c5")).isTrue()
    }
}
