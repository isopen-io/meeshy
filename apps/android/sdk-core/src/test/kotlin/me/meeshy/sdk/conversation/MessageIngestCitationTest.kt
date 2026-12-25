package me.meeshy.sdk.conversation

import com.google.common.truth.Truth.assertThat
import io.mockk.coEvery
import io.mockk.mockk
import kotlinx.coroutines.flow.flowOf
import me.meeshy.sdk.e2ee.EndToEndRegimeLedger
import me.meeshy.sdk.model.ApiMessage
import me.meeshy.sdk.model.ApiMessageReplyPreview
import me.meeshy.sdk.model.ApiPostReplyTarget
import me.meeshy.sdk.model.ApiResponse
import me.meeshy.sdk.net.api.MessageApi
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import retrofit2.Response

@RunWith(RobolectricTestRunner::class)
class MessageIngestCitationTest {

    private fun reply(postReplyTo: ApiPostReplyTarget? = null, storyReplyToId: String? = null) =
        ApiMessage(id = "m1", conversationId = "c1", postReplyTo = postReplyTo, storyReplyToId = storyReplyToId)

    private val quoted = ApiMessageReplyPreview(id = "m0", content = "avant")

    private fun answer(quote: ApiMessageReplyPreview? = null) = ApiMessage(
        id = "r1",
        conversationId = "c1",
        content = "entendu",
        createdAt = "2026-06-01T10:00:00Z",
        replyToId = "m0",
        replyTo = quote,
    )

    private fun page(vararg messages: ApiMessage) = ApiResponse(success = true, data = messages.toList())

    /** What the cached answer keeps of its quote once [read] has gone through. */
    private suspend fun MessageCollaboratorHarness.quoteLeftBy(quote: ApiMessageReplyPreview = quoted, read: suspend () -> Unit): ApiMessageReplyPreview? {
        seedSynced(answer(quote))
        read()
        val left = cachedMessage("r1")
        assertThat(left.content).isEqualTo("entendu")
        assertThat(left.replyToId).isEqualTo("m0")
        return left.replyTo
    }

    @Test
    fun `a reply whose story snapshot did not travel is engraved as an unavailable story`() = runHarnessTest { harness ->
        MessageIngestPipeline(harness.database).ingest(listOf(reply(storyReplyToId = "s1")), harness.clock.now)

        assertThat(harness.cachedMessage("m1").postReplyTo).isEqualTo(ApiPostReplyTarget(id = "s1", unavailable = true))
    }

    @Test
    fun `a mood snapshot is engraved with its emoji and survives a lighter echo`() = runHarnessTest { harness ->
        val pipeline = MessageIngestPipeline(harness.database)
        val mood = ApiPostReplyTarget(id = "p1", moodEmoji = "😀", previewText = "Heureux", createdAt = "2026-10-01T10:00:00Z")
        pipeline.ingest(listOf(reply(postReplyTo = mood, storyReplyToId = "p1")), harness.clock.now)

        pipeline.ingest(listOf(reply(storyReplyToId = "p1")), harness.clock.now + 1)

        assertThat(harness.cachedMessage("m1").postReplyTo).isEqualTo(mood)
    }

    @Test
    fun `the thread's window shows what its replies quote - a quoted message it only names has nothing left to show (26334)`() = runHarnessTest { harness ->
        val database = harness.database
        val api = mockk<MessageApi> { coEvery { listConditional(any(), any()) } returns Response.success(page(answer())) }
        val window = MessageCacheSource("c1", database, database.messageDao(), database.syncMetaDao(), api, harness.clock, flowOf(HistoryWindow.Recent(50)))

        assertThat(harness.quoteLeftBy { window.revalidate() }).isNull()
    }

    @Test
    fun `a page of the history and a prefetched one say it too (26334)`() = runHarnessTest { harness ->
        val database = harness.database
        val api = mockk<MessageApi> { coEvery { listAround(any(), any(), any()) } returns page(answer()) }
        val history = MessageHistoryReader(api, database, database.messageDao(), database.syncMetaDao(), harness.clock)
        val prefetched = RoomMessagePrefetchStore(
            database,
            database.messageDao(),
            harness.clock,
            regime = EndToEndRegimeKeeper(EndToEndRegimeLedger.None, database),
        )

        assertThat(harness.quoteLeftBy { history.refreshMessage("c1", "r1") }).isNull()
        assertThat(harness.quoteLeftBy { prefetched.persist(listOf(answer()), "c1") }).isNull()
    }

    @Test
    fun `a search result names the quoted message without ever showing it, and takes nothing away (26334)`() = runHarnessTest { harness ->
        val api = mockk<MessageApi> { coEvery { search(any(), any(), any(), any()) } returns page(answer()) }
        val search = MessageSearchReader(api, harness.database, harness.clock)

        assertThat(harness.quoteLeftBy { search.search("c1", "entendu", cursor = null, limit = 20) }).isEqualTo(quoted)
    }

    @Test
    fun `a replayed reply that only names a deleted message keeps the quote that says so (26210)`() = runHarnessTest { harness ->
        val deleted = quoted.copy(content = "", deletedAt = "2026-06-01T10:30:00Z")
        val socket = MessageIngestPipeline(harness.database)

        assertThat(harness.quoteLeftBy(deleted) { socket.ingest(listOf(answer()), harness.clock.now + 1) }).isEqualTo(deleted)
    }
}
