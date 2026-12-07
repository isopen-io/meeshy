package me.meeshy.sdk.conversation

import androidx.room.Room
import androidx.test.core.app.ApplicationProvider
import com.google.common.truth.Truth.assertThat
import io.mockk.every
import io.mockk.mockk
import io.mockk.spyk
import java.util.concurrent.Executors
import kotlinx.coroutines.asCoroutineDispatcher
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.take
import kotlinx.coroutines.flow.toList
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeout
import kotlinx.coroutines.async
import kotlinx.coroutines.delay
import me.meeshy.core.database.MeeshyDatabase
import me.meeshy.core.database.entity.ConversationEntity
import me.meeshy.sdk.model.ApiConversation
import me.meeshy.sdk.net.MeeshyApi
import me.meeshy.sdk.outbox.OutboxRepository
import org.junit.After
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/**
 * #22542 — un fil ouvert observe sa conversation par une dizaine de collecteurs, tous sur le fil principal.
 * Chaque écriture dans la table des conversations les réveillait, et chacun redécodait le même JSON sur
 * le fil principal. La ligne se décode hors du fil qui collecte, et une ligne réécrite à l'identique ne
 * se redécode pas.
 */
@RunWith(RobolectricTestRunner::class)
class ConversationStreamDecodeTest {

    private lateinit var db: MeeshyDatabase

    @Before
    fun setUp() {
        db = Room.inMemoryDatabaseBuilder(ApplicationProvider.getApplicationContext(), MeeshyDatabase::class.java)
            .allowMainThreadQueries()
            .build()
    }

    @After
    fun tearDown() {
        db.close()
    }

    private fun row(title: String, cachedAt: Long) = ConversationEntity(
        id = "c1",
        payload = MeeshyApi.json.encodeToString(ApiConversation.serializer(), ApiConversation(id = "c1", title = title)),
        updatedAt = 1L,
        cachedAt = cachedAt,
    )

    private fun repository(memory: ConversationOpeningMemory = ConversationOpeningMemory()) = ConversationRepository(
        mockk(relaxed = true),
        db,
        db.conversationDao(),
        db.syncMetaDao(),
        OutboxRepository(db, db.outboxDao()),
        openingMemory = memory,
    )

    @Test
    fun `the row is decoded off the thread that collects it`() = runBlocking {
        db.conversationDao().upsertAll(listOf(row("Awa", cachedAt = 1L)))
        val decodedOn = mutableListOf<String>()
        val memory = spyk(ConversationOpeningMemory())
        every { memory.rememberConversation(any()) } answers {
            decodedOn += Thread.currentThread().name
            callOriginal()
        }
        val collector = Executors.newSingleThreadExecutor { Thread(it, "collecteur") }.asCoroutineDispatcher()

        val served = collector.use { withContext(it) { repository(memory).conversationStream("c1").first() } }

        assertThat(served?.title).isEqualTo("Awa")
        assertThat(decodedOn).isNotEmpty()
        assertThat(decodedOn).doesNotContain("collecteur")
    }

    @Test
    fun `a row rewritten with the same payload is not served again`() = runBlocking {
        db.conversationDao().upsertAll(listOf(row("Awa", cachedAt = 1L)))
        val stream = repository().conversationStream("c1")

        val served = async { withTimeout(5_000) { stream.take(2).toList() } }
        delay(300)
        db.conversationDao().upsertAll(listOf(row("Awa", cachedAt = 2L)))
        delay(300)
        db.conversationDao().upsertAll(listOf(row("Awa Diop", cachedAt = 3L)))

        assertThat(served.await().map { it?.title }).containsExactly("Awa", "Awa Diop").inOrder()
    }
}
