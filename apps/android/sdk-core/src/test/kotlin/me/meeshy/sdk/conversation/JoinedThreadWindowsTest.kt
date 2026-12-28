package me.meeshy.sdk.conversation

import com.google.common.truth.Truth.assertThat
import io.mockk.mockk
import java.time.Instant
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.flowOf
import me.meeshy.sdk.cache.CacheResult
import me.meeshy.sdk.e2ee.EndToEndRegimeLedger
import me.meeshy.sdk.model.ApiMessage
import me.meeshy.sdk.model.ApiResponse
import me.meeshy.sdk.model.sync.SocketAbsence
import me.meeshy.sdk.model.sync.SyncThreadWindow
import me.meeshy.sdk.net.api.MessageApi
import okhttp3.Headers.Companion.headersOf
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import retrofit2.Response

/** #26651 — au retour d'une absence, les fils changés arrivent avec la liste : les ouvrir ensuite ne demande rien. */
@RunWith(RobolectricTestRunner::class)
class JoinedThreadWindowsTest {

    private class Gateway : MessageApi by mockk<MessageApi>() {
        val read = mutableListOf<String>()

        override suspend fun listConditional(conversationId: String, ifNoneMatch: String?): Response<ApiResponse<List<ApiMessage>>> {
            read += conversationId
            return Response.success(ApiResponse(success = true, data = emptyList()), headersOf("ETag", "\"x\""))
        }
    }

    private val base: Instant = Instant.parse("2026-06-01T10:00:00Z")
    private val gateway = Gateway()
    private var isForeground = true
    private val absence = SocketAbsence { AWAY }

    private fun message(index: Int, thread: String = "c1") =
        ApiMessage(id = "$thread-m$index", conversationId = thread, content = "message $index", createdAt = base.plusSeconds(index.toLong()).toString())

    private fun MessageCollaboratorHarness.repository(): MessageRepository {
        clock.now = System.currentTimeMillis()
        return MessageRepository(
            gateway, database, database.messageDao(), database.syncMetaDao(), outbox, clock,
            regime = EndToEndRegimeKeeper(EndToEndRegimeLedger.None, database),
        )
    }

    private fun joining(messages: MessageRepository, threads: List<String> = listOf("c1", "c2")) = JoinedThreadWindows(
        expecting = { messages.expectWindow(it) },
        threads = { threads },
        connections = flowOf(true),
        isForeground = { isForeground },
        io = Dispatchers.Unconfined,
        absence = absence,
    )

    private suspend fun MessageRepository.shown(thread: String) =
        (messagesStream(thread).first { it !is CacheResult.Syncing && it !is CacheResult.Empty } as CacheResult.Fresh).value.map { it.message.id }

    @Test
    fun `les fils joints s ouvrent sans aucune lecture, un fil sans fenetre garde la sienne`() = runHarnessTest { harness ->
        val messages = harness.repository()
        val expected = joining(messages).expect(SINCE)!!

        expected.adopt(mapOf("c1" to SyncThreadWindow(listOf(message(2), message(1)), "w1"), "c9" to SyncThreadWindow(listOf(message(1, "c9")), "w9")), "en,fr")

        assertThat(messages.shown("c1")).containsExactly("c1-m1", "c1-m2").inOrder()
        assertThat(messages.shown("c9")).containsExactly("c9-m1")
        assertThat(gateway.read).isEmpty()
        assertThat(harness.database.syncMetaDao().etag("messages:c1")).isEqualTo("w1")
        assertThat(harness.database.syncMetaDao().etagRequestKey("messages:c1")).isEqualTo("en,fr")
        assertThat(messages.isWindowRead("c2")).isFalse()
    }

    @Test
    fun `un message supprime pendant l absence s en va, celui que la socket apporte pendant la requete reste`() = runHarnessTest { harness ->
        val messages = harness.repository()
        listOf(1, 2, 3).forEach { harness.seedSynced(message(it)) }
        val expected = joining(messages).expect(SINCE)!!
        harness.seedSynced(message(5))

        expected.adopt(mapOf("c1" to SyncThreadWindow(listOf(message(4), message(3), message(1)), "w1")), null)

        assertThat(harness.database.messageDao().listForConversation("c1").map { it.id })
            .containsExactly("c1-m1", "c1-m3", "c1-m4", "c1-m5")
    }

    @Test
    fun `un fil change hors du releve, dont l appareil tient quelque chose, se lit par sa route`() = runHarnessTest { harness ->
        val messages = harness.repository()
        harness.seedSynced(message(1, "c9"))
        val expected = joining(messages).expect(SINCE)!!

        expected.adopt(mapOf("c9" to SyncThreadWindow(listOf(message(2, "c9")), "w9")), null)

        assertThat(harness.database.messageDao().listForConversation("c9").map { it.id }).containsExactly("c9-m1")
        assertThat(messages.isWindowRead("c9")).isFalse()
    }

    @Test
    fun `rien ne se demande en arriere-plan, apres rattrapage, ni quand un push a deja apporte un message`() = runHarnessTest { harness ->
        val messages = harness.repository()
        isForeground = false
        assertThat(joining(messages).expect(SINCE)).isNull()

        isForeground = true
        joining(messages).expect(SINCE)!!.caughtUp()
        assertThat(joining(messages).expect(SINCE)).isNull()

        harness.seedSynced(message(60))
        val launched = SocketAbsence { AWAY }
        val pushed = JoinedThreadWindows({ messages.expectWindow(it) }, { listOf("c1") }, flowOf(true), { true }, Dispatchers.Unconfined, launched)
        assertThat(pushed.expect(SINCE)).isNull()
        assertThat(launched.since()).isNull()
    }

    private companion object {
        val SINCE: Long = Instant.parse("2026-06-01T10:00:30Z").toEpochMilli()
        val AWAY: Long = Instant.parse("2026-06-02T10:00:00Z").toEpochMilli()
    }
}
