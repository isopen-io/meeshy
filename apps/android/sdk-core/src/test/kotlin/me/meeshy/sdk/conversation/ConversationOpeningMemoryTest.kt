package me.meeshy.sdk.conversation

import androidx.room.Room
import androidx.test.core.app.ApplicationProvider
import com.google.common.truth.Truth.assertThat
import io.mockk.mockk
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.test.runTest
import me.meeshy.core.database.MeeshyDatabase
import me.meeshy.core.database.entity.ConversationEntity
import me.meeshy.sdk.model.ApiConversation
import me.meeshy.sdk.model.ApiMessage
import me.meeshy.sdk.net.MeeshyApi
import me.meeshy.sdk.outbox.OutboxRepository
import org.junit.After
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/**
 * #21923 — ce qu'un fil peut peindre dès sa première image : la conversation telle que la liste l'a lue,
 * et la dernière fenêtre de messages que le fil a montrée. Rien de plus, et rien d'un autre compte.
 */
@RunWith(RobolectricTestRunner::class)
class ConversationOpeningMemoryTest {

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

    private fun conversation(id: String, title: String = "Talkie") = ApiConversation(id = id, title = title, unreadCount = 2)

    private fun window(vararg ids: String) = ids.map { LocalMessage(ApiMessage(id = it, conversationId = "c1", senderId = "u2", content = it)) }

    @Test
    fun `a conversation the cached list decoded is known before any screen asks for it`() = runTest {
        val memory = ConversationOpeningMemory()
        db.conversationDao().upsertAll(
            listOf(
                ConversationEntity(
                    id = "c1",
                    payload = MeeshyApi.json.encodeToString(ApiConversation.serializer(), conversation("c1")),
                    updatedAt = 1L,
                    cachedAt = 1L,
                    unreadCount = 2,
                ),
            ),
        )
        val repository = ConversationRepository(
            mockk(relaxed = true),
            db,
            db.conversationDao(),
            db.syncMetaDao(),
            OutboxRepository(db, db.outboxDao()),
            openingMemory = memory,
        )

        repository.cachedConversations().first()

        assertThat(memory.conversation("c1")?.title).isEqualTo("Talkie")
    }

    @Test
    fun `the warmed list is kept whole and in cache order for the list's first frame, and forgotten at logout (#22174)`() = runTest {
        val memory = ConversationOpeningMemory()
        db.conversationDao().upsertAll(
            listOf(1L to "c1", 2L to "c2").map { (at, id) ->
                ConversationEntity(
                    id = id,
                    payload = MeeshyApi.json.encodeToString(ApiConversation.serializer(), conversation(id)),
                    updatedAt = at,
                    cachedAt = at,
                    unreadCount = 2,
                )
            },
        )
        val repository = ConversationRepository(
            mockk(relaxed = true),
            db,
            db.conversationDao(),
            db.syncMetaDao(),
            OutboxRepository(db, db.outboxDao()),
            openingMemory = memory,
        )

        repository.warmListMemory()

        assertThat(memory.list().map { it.id }).containsExactly("c2", "c1").inOrder()
        memory.clear()
        assertThat(memory.list()).isEmpty()
    }

    @Test
    fun `the row a thread reads is remembered for its next opening`() = runTest {
        val memory = ConversationOpeningMemory()
        db.conversationDao().upsertAll(
            listOf(
                ConversationEntity(
                    id = "c2",
                    payload = MeeshyApi.json.encodeToString(ApiConversation.serializer(), conversation("c2", "Awa")),
                    updatedAt = 1L,
                    cachedAt = 1L,
                ),
            ),
        )
        val repository = ConversationRepository(
            mockk(relaxed = true),
            db,
            db.conversationDao(),
            db.syncMetaDao(),
            OutboxRepository(db, db.outboxDao()),
            openingMemory = memory,
        )

        repository.conversationStream("c2").first()

        assertThat(memory.conversation("c2")?.title).isEqualTo("Awa")
    }

    @Test
    fun `the last window shown is served back, and only the most recent threads are held`() {
        val memory = ConversationOpeningMemory()

        (1..ConversationOpeningMemory.MAX_WINDOWS + 1).forEach { memory.rememberWindow("c$it", window("m$it")) }

        assertThat(memory.window("c1")).isNull()
        assertThat(memory.window("c2")?.map { it.message.id }).containsExactly("m2")
    }

    @Test
    fun `an empty window is not a window to paint`() {
        val memory = ConversationOpeningMemory()

        memory.rememberWindow("c1", emptyList())

        assertThat(memory.window("c1")).isNull()
    }

    @Test
    fun `signing out forgets every conversation and every window`() = runTest {
        val memory = ConversationOpeningMemory()
        memory.rememberConversations(listOf(conversation("c1")))
        memory.rememberWindow("c1", window("m1"))

        memory.clear()

        assertThat(memory.conversation("c1")).isNull()
        assertThat(memory.window("c1")).isNull()
    }
}
