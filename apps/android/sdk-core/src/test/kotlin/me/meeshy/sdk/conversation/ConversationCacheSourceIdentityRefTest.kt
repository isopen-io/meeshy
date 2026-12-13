package me.meeshy.sdk.conversation

import androidx.room.Room
import androidx.test.core.app.ApplicationProvider
import com.google.common.truth.Truth.assertThat
import io.mockk.coEvery
import io.mockk.coVerify
import io.mockk.mockk
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.decodeFromString
import kotlinx.serialization.json.Json
import me.meeshy.core.database.MeeshyDatabase
import me.meeshy.core.database.dao.SearchIndexDao
import me.meeshy.sdk.cache.CacheClock
import me.meeshy.sdk.identity.IdentityRefResolver
import me.meeshy.sdk.identity.KnownPeopleConversationIdentities
import me.meeshy.sdk.identity.KnownPeopleStore
import me.meeshy.sdk.model.ApiConversation
import me.meeshy.sdk.model.ApiResponse
import me.meeshy.sdk.model.Pagination
import me.meeshy.sdk.model.identity.PersonIdentity
import me.meeshy.sdk.net.MeeshyApi
import me.meeshy.sdk.net.api.ConversationApi
import me.meeshy.sdk.net.api.IdentityRefConversationListApi
import me.meeshy.sdk.search.LocalSearchIndex
import org.junit.After
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import retrofit2.Response

/**
 * #23275 — la liste lue avec `identity-ref` se complète depuis le cache de personnes avant d'atteindre Room.
 * #23296 — quand une personne réduite ne se résout pas (budget d'identités épuisé ou indisponible, réseau), la MÊME page est
 * relue sans l'annonce : Room ne reçoit jamais un nom ou un avatar vide.
 */
@RunWith(RobolectricTestRunner::class)
class ConversationCacheSourceIdentityRefTest {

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

    private val json = Json { ignoreUnknownKeys = true; explicitNulls = false }

    private val reduced = json.decodeFromString(
        ApiConversation.serializer(),
        """{"id":"c1","type":"direct","participants":[{"id":"p1","userId":"u1","user":{"id":"u1","identityVersion":"v1"}}]}""",
    )

    private val whole = json.decodeFromString(
        ApiConversation.serializer(),
        """{"id":"c1","type":"direct","participants":[{"id":"p1","userId":"u1","displayName":"Ada","avatar":"https://a/1.jpg",
            "user":{"id":"u1","username":"ada","displayName":"Ada","avatar":"https://a/1.jpg","identityVersion":"v1"}}]}""",
    )

    private fun page(row: ApiConversation) = Response.success(
        ApiResponse(success = true, data = listOf(row), pagination = Pagination(total = 1, offset = 0, limit = 100, hasMore = false)),
    )

    private fun TestScope.source(
        api: ConversationApi,
        tagged: IdentityRefConversationListApi,
        identities: suspend (List<String>) -> List<PersonIdentity>?,
    ): ConversationCacheSource {
        val store = KnownPeopleStore(null, backgroundScope)
        return ConversationCacheSource(
            db, db.conversationDao(), db.syncMetaDao(), api, clock, LocalSearchIndex(SearchIndexDao(db)),
            identities = KnownPeopleConversationIdentities(
                store = store,
                resolver = IdentityRefResolver(identities, store, backgroundScope),
                taggedListApi = tagged,
                announce = { true },
            ),
        )
    }

    private suspend fun cached(): ApiConversation? =
        db.conversationDao().find("c1")?.let { MeeshyApi.json.decodeFromString<ApiConversation>(it.payload) }

    @Test
    fun `une page reduite se complete depuis la route d'identites avant d'etre ecrite`() = runTest {
        val api = mockk<ConversationApi>()
        val tagged = mockk<IdentityRefConversationListApi>()
        coEvery { tagged.listConditional(any(), any(), any(), any(), any()) } returns page(reduced)

        source(api, tagged) { ids -> ids.map { PersonIdentity(it, "ada", "Ada", "https://a/1.jpg", null, "v1") } }.revalidate()

        val row = cached()?.participants?.single()
        assertThat(row?.displayName).isEqualTo("Ada")
        assertThat(row?.avatar).isEqualTo("https://a/1.jpg")
        coVerify(exactly = 0) { api.listConditional(any(), any(), any(), any()) }
    }

    @Test
    fun `un refus du budget d'identites relit la page sans identity-ref et n'ecrit jamais de nom vide`() = runTest {
        val api = mockk<ConversationApi>()
        val tagged = mockk<IdentityRefConversationListApi>()
        coEvery { tagged.listConditional(any(), any(), any(), any(), any()) } returns page(reduced)
        coEvery { api.listConditional(any(), any(), any(), any()) } returns page(whole)

        source(api, tagged) { null }.revalidate()

        val row = cached()?.participants?.single()
        assertThat(row?.displayName).isEqualTo("Ada")
        coVerify(exactly = 1) { api.listConditional(0, any(), null, null) }
    }
}
