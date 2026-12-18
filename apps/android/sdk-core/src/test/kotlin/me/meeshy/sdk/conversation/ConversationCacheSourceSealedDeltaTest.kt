package me.meeshy.sdk.conversation

import androidx.room.Room
import androidx.test.core.app.ApplicationProvider
import com.google.common.truth.Truth.assertThat
import io.mockk.coEvery
import io.mockk.mockk
import kotlinx.coroutines.test.runTest
import me.meeshy.core.database.MeeshyDatabase
import me.meeshy.core.database.dao.SearchIndexDao
import me.meeshy.sdk.cache.CacheClock
import me.meeshy.sdk.e2ee.EndToEndRegimeLedger
import me.meeshy.sdk.e2ee.InMemoryEndToEndRegimeLedger
import me.meeshy.sdk.model.ApiConversation
import me.meeshy.sdk.model.ApiMessage
import me.meeshy.sdk.model.ApiResponse
import me.meeshy.sdk.model.Pagination
import me.meeshy.sdk.net.api.ConversationApi
import me.meeshy.sdk.search.LocalSearchIndex
import me.meeshy.sdk.sync.SyncDeltaFetching
import me.meeshy.sdk.sync.SyncDeltaOutcome
import org.junit.After
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import retrofit2.Response

/**
 * #24493 (E3) — un delta `/sync` qui dit une conversation sortie est une PAGE SERVIE, signée par personne : il retire la
 * conversation de la liste ; les lignes d'un fil scellé restent, leur clair n'existant qu'au coffre de cet appareil.
 * Modèle de menace : serveur compromis qui glisse une conversation chiffrée dans `deletedConversationIds`.
 */
@RunWith(RobolectricTestRunner::class)
class ConversationCacheSourceSealedDeltaTest {

    private lateinit var db: MeeshyDatabase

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

    private fun page(vararg rows: ApiConversation) = Response.success(
        ApiResponse(success = true, data = rows.toList(), pagination = Pagination(total = rows.size, offset = 0, limit = 100, hasMore = false)),
    )

    private fun source(api: ConversationApi, sync: SyncDeltaFetching, ledger: EndToEndRegimeLedger) = ConversationCacheSource(
        db, db.conversationDao(), db.syncMetaDao(), api, clock, LocalSearchIndex(SearchIndexDao(db)),
        endToEnd = ledger,
        syncDelta = sync,
    )

    private val leaving = SyncDeltaFetching {
        SyncDeltaOutcome.Delta(rows = emptyList(), deletedIds = listOf("c1"), checkpoint = T1, complete = true, hasGap = false, validator = null)
    }

    private suspend fun seed(ledger: EndToEndRegimeLedger, message: ApiMessage): ConversationApi {
        val api = mockk<ConversationApi>()
        coEvery { api.listConditional(any(), any(), any(), any()) } returns page(ApiConversation(id = "c1", type = "group", title = "Groupe", updatedAt = T1))
        source(api, SyncDeltaFetching.None, ledger).revalidate()
        db.messageDao().upsertAll(listOf(MessageEntityFactory.cached(message, clock.nowMillis())))
        coEvery { api.listConditional(any(), any(), any(), any()) } returns page()
        return api
    }

    @Test
    fun `a sync delta that drops a conversation learned end to end keeps the rows of its thread`() = runTest {
        val ledger = InMemoryEndToEndRegimeLedger().apply { learn("c1") }
        val sealed = ApiMessage(
            id = "m1", conversationId = "c1", senderId = "alice", content = "[Encrypted]", isEncrypted = true, encryptionMode = "e2ee", createdAt = T1,
        )
        val api = seed(ledger, sealed)

        source(api, leaving, ledger).revalidate()

        assertThat(db.conversationDao().find("c1")).isNull()
        assertThat(db.messageDao().find("m1")).isNotNull()
    }

    @Test
    fun `a sync delta that drops a conversation in clear still empties its thread`() = runTest {
        val ledger = InMemoryEndToEndRegimeLedger()
        val api = seed(ledger, ApiMessage(id = "m1", conversationId = "c1", senderId = "alice", content = "en clair", createdAt = T1))

        source(api, leaving, ledger).revalidate()

        assertThat(db.conversationDao().find("c1")).isNull()
        assertThat(db.messageDao().find("m1")).isNull()
    }

    private companion object {
        const val T1 = "2023-11-14T20:00:00.000Z"
    }
}
