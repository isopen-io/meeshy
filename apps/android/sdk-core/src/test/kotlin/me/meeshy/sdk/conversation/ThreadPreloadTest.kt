package me.meeshy.sdk.conversation

import com.google.common.truth.Truth.assertThat
import io.mockk.mockk
import java.io.IOException
import java.time.Instant
import kotlinx.coroutines.flow.first
import me.meeshy.core.database.entity.SyncMetaEntity
import me.meeshy.sdk.cache.CacheResult
import me.meeshy.sdk.e2ee.EndToEndRegimeLedger
import me.meeshy.sdk.model.ApiMessage
import me.meeshy.sdk.model.ApiResponse
import me.meeshy.sdk.model.CursorPagination
import me.meeshy.sdk.model.MessagesApiResponse
import me.meeshy.sdk.net.api.MessageApi
import okhttp3.Headers.Companion.headersOf
import okhttp3.ResponseBody.Companion.toResponseBody
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import retrofit2.Response

/**
 * #26651 — le préchargement de la liste EST la lecture d'ouverture du fil : l'ouvrir dans sa fenêtre de fraîcheur ne
 * redemande rien, la relire ensuite rend un 304, et un fil court détenu en entier ne se précharge plus.
 */
@RunWith(RobolectricTestRunner::class)
class ThreadPreloadTest {

    /** La passerelle d'un fil : la page récente sous son validateur, l'arrière par curseur ; elle compte ses lectures. */
    private class Gateway(var history: List<ApiMessage>, var isDown: Boolean = false) : MessageApi by mockk<MessageApi>() {
        val validators = mutableListOf<String?>()
        var notModified = 0
        var forward = 0
        var backward = 0

        override suspend fun listConditional(conversationId: String, ifNoneMatch: String?): Response<ApiResponse<List<ApiMessage>>> {
            validators += ifNoneMatch
            if (isDown) throw IOException("offline")
            val page = history.takeLast(PAGE).asReversed()
            val etag = "\"${page.hashCode()}\""
            if (ifNoneMatch == etag) {
                notModified += 1
                return Response.error("".toResponseBody(null), notModifiedRaw())
            }
            return Response.success(ApiResponse(success = true, data = page), headersOf("ETag", etag))
        }

        override suspend fun listAfter(conversationId: String, after: String, limit: Int?): MessagesApiResponse {
            forward += 1
            return MessagesApiResponse(success = true, cursorPagination = CursorPagination(hasMore = false))
        }

        override suspend fun list(conversationId: String, offset: Int?, limit: Int?, before: String?): ApiResponse<List<ApiMessage>> {
            backward += 1
            val older = history.takeWhile { it.id != before }
            return ApiResponse(
                success = true,
                data = older.takeLast(limit!!).asReversed(),
                cursorPagination = CursorPagination(hasMore = older.size > limit),
            )
        }

        private fun notModifiedRaw() = okhttp3.Response.Builder().code(304).message("Not Modified")
            .protocol(okhttp3.Protocol.HTTP_1_1).request(okhttp3.Request.Builder().url("http://localhost/").build()).build()
    }

    private val base: Instant = Instant.parse("2026-06-01T10:00:00Z")

    private fun message(index: Int) =
        ApiMessage(id = "m$index", conversationId = CONVERSATION, content = "message $index", createdAt = base.plusSeconds(index.toLong()).toString())

    private fun thread(size: Int) = (1..size).map(::message)

    private fun MessageCollaboratorHarness.repository(api: MessageApi): MessageRepository {
        clock.now = System.currentTimeMillis()
        return MessageRepository(
            api,
            database,
            database.messageDao(),
            database.syncMetaDao(),
            outbox,
            clock,
            regime = EndToEndRegimeKeeper(EndToEndRegimeLedger.None, database),
        )
    }

    private suspend fun MessageRepository.open() = messagesStream(CONVERSATION).first { it !is CacheResult.Syncing && it !is CacheResult.Empty }

    @Test
    fun `ouvrir un fil qui vient d etre precharge ne demande rien`() = runHarnessTest { harness ->
        val gateway = Gateway(thread(5))
        val messages = harness.repository(gateway)

        ThreadPreloadReader(messages).preload(CONVERSATION)
        val opened = messages.open()

        assertThat(opened).isInstanceOf(CacheResult.Fresh::class.java)
        assertThat((opened as CacheResult.Fresh).value.map { it.message.id }).containsExactly("m1", "m2", "m3", "m4", "m5").inOrder()
        assertThat(messages.isCacheFresh(CONVERSATION)).isTrue()
        assertThat(gateway.validators).hasSize(1)
    }

    @Test
    fun `passe la fenetre de fraicheur, un fil inchange se confirme sans etre retelecharge`() = runHarnessTest { harness ->
        val gateway = Gateway(thread(5))
        val messages = harness.repository(gateway)
        ThreadPreloadReader(messages).preload(CONVERSATION)

        messages.refresh(CONVERSATION)

        assertThat(gateway.validators).hasSize(2)
        assertThat(gateway.validators.last()).isNotNull()
        assertThat(gateway.notModified).isEqualTo(1)
    }

    @Test
    fun `un fil court precharge est tenu pour lu en entier, un fil jamais lu non`() = runHarnessTest { harness ->
        val messages = harness.repository(Gateway(thread(3)))
        val store = RoomMessagePrefetchStore(harness.database.messageDao(), messages)
        assertThat(store.heldWindow(CONVERSATION, PAGE).isWindowRead).isFalse()

        ThreadPreloadReader(messages).preload(CONVERSATION)

        val held = store.heldWindow(CONVERSATION, PAGE)
        assertThat(held.isWindowRead).isTrue()
        assertThat(held.heldIds).containsExactly("m1", "m2", "m3")
    }

    @Test
    fun `apres une longue absence le prechargement lit une page, et remonter le fil comble le trou`() = runHarnessTest { harness ->
        val gateway = Gateway(thread(100))
        thread(10).forEach { harness.seedSynced(it) }
        val heldUpTo = base.plusSeconds(10).toEpochMilli()
        harness.database.syncMetaDao().upsert(SyncMetaEntity("messages:$CONVERSATION", 1L, heldUpTo, null, null))
        val messages = harness.repository(gateway)

        ThreadPreloadReader(messages).preload(CONVERSATION)
        val opened = messages.open() as CacheResult.Fresh
        assertThat(opened.value.map { it.message.id }).containsExactlyElementsIn((81..100).map { "m$it" }).inOrder()
        assertThat(gateway.forward).isEqualTo(0)

        messages.loadOlder(CONVERSATION)
        val older = messages.open() as CacheResult.Fresh
        assertThat(older.value.map { it.message.id }).containsExactlyElementsIn((51..100).map { "m$it" }).inOrder()
    }

    @Test
    fun `un prechargement qui echoue ne laisse aucune trace, le fil reste a lire`() = runHarnessTest { harness ->
        val gateway = Gateway(thread(3), isDown = true)
        val messages = harness.repository(gateway)

        val failure = runCatching { ThreadPreloadReader(messages).preload(CONVERSATION) }.exceptionOrNull()

        assertThat(failure).isNotNull()
        assertThat(messages.isWindowRead(CONVERSATION)).isFalse()
        assertThat(harness.database.messageDao().listForConversation(CONVERSATION)).isEmpty()
    }

    @Test
    fun `une derniere page aussi longue que la limite ne fait pas demander une page vide`() = runHarnessTest { harness ->
        val gateway = Gateway(thread(PAGE + MessageHistoryReader.OLDER_PAGE_SIZE))
        val messages = harness.repository(gateway)
        ThreadPreloadReader(messages).preload(CONVERSATION)

        val hasMore = messages.loadOlder(CONVERSATION)

        assertThat(hasMore).isFalse()
        assertThat(gateway.backward).isEqualTo(1)
    }

    private companion object {
        const val CONVERSATION = "c1"
        const val PAGE = 20
    }
}
