package me.meeshy.sdk.conversation

import com.google.common.truth.Truth.assertThat
import io.mockk.coEvery
import io.mockk.mockk
import kotlinx.coroutines.flow.flowOf
import me.meeshy.sdk.model.ApiMessage
import me.meeshy.sdk.model.ApiMessageAttachment
import me.meeshy.sdk.model.ApiResponse
import me.meeshy.sdk.model.CursorPagination
import me.meeshy.sdk.model.MessageConsumedEvent
import me.meeshy.sdk.model.MessagePinChanged
import me.meeshy.sdk.model.MessageRemoved
import me.meeshy.sdk.model.MessagesApiResponse
import me.meeshy.sdk.model.Pagination
import me.meeshy.sdk.net.SessionTransitionFlags
import me.meeshy.sdk.net.api.MessageApi
import me.meeshy.sdk.outbox.OutboxOwnerSource
import me.meeshy.sdk.session.AccountFence
import me.meeshy.sdk.session.withAccountTicket
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import retrofit2.Response

/** #26863 — un message parti ne laisse aucun fichier sur l'appareil, et n'emporte que les siens. */
@RunWith(RobolectricTestRunner::class)
class DepartedMessageFilesTest {

    private class RecordingPurger : DeletedAttachmentFilePurger {
        val purged = mutableListOf<Set<String>>()
        override suspend fun purge(urls: Set<String>) {
            purged += urls
        }
    }

    private val files = RecordingPurger()

    private fun url(piece: String) = "https://m.test/$piece.jpg"

    private fun message(id: String, vararg pieces: String, at: String = "2026-06-01T10:00:00Z") = ApiMessage(
        id = id, conversationId = "c1", senderId = "alice", content = "", createdAt = at,
        attachments = pieces.map { ApiMessageAttachment(id = it, mimeType = "image/jpeg", fileUrl = url(it)) },
    )

    private fun applier(harness: MessageCollaboratorHarness, updater: CachedMessageUpdater = harness.updater) =
        MessageDeltaApplier(harness.database, updater, harness.clock, files = files)

    private fun writer(harness: MessageCollaboratorHarness) =
        MessageMutationWriter(harness.updater, harness.outbox, harness.clock, files = files)

    @Test
    fun `a message deleted for everyone takes its files, and only its own`() = runHarnessTest { harness ->
        harness.seedSynced(message("m1", "a", "b"))
        harness.seedSynced(message("m2", "c"))

        applier(harness).apply(MessageRemoved("m1", "c1", "2026-06-01T11:00:00Z"), viewerId = "me")

        assertThat(files.purged).containsExactly(setOf(url("a"), url("b")))
    }

    @Test
    fun `the same deletion twice, or one of an unknown message, erases nothing more`() = runHarnessTest { harness ->
        harness.seedSynced(message("m1", "a"))
        val deletion = MessageRemoved("m1", "c1", "2026-06-01T11:00:00Z")

        applier(harness).apply(deletion, viewerId = "me")
        applier(harness).apply(deletion, viewerId = "me")
        applier(harness).apply(deletion.copy(messageId = "inconnu"), viewerId = "me")

        assertThat(files.purged).hasSize(1)
    }

    @Test
    fun `an ephemeral message that expired takes its files, announced or on this device`() = runHarnessTest { harness ->
        harness.seedSynced(message("m1", "a"))
        harness.seedSynced(message("m2", "b"))

        applier(harness).apply(MessageRemoved("m1", "c1", expired = true), viewerId = "me")
        applier(harness).expireLocally(listOf("m2"))

        assertThat(files.purged).containsExactly(setOf(url("a")), setOf(url("b"))).inOrder()
    }

    @Test
    fun `a view once opened by me takes its files, one opened by someone else keeps them`() = runHarnessTest { harness ->
        harness.seedSynced(message("m1", "a").copy(isViewOnce = true))
        harness.seedSynced(message("m2", "b").copy(isViewOnce = true))

        applier(harness).apply(MessageConsumedEvent(messageId = "m1", conversationId = "c1", userId = "me"), viewerId = "me")
        applier(harness).apply(MessageConsumedEvent(messageId = "m2", conversationId = "c1", userId = "bob"), viewerId = "me")

        assertThat(files.purged).containsExactly(setOf(url("a")))
    }

    @Test
    fun `an event that removes nothing erases nothing`() = runHarnessTest { harness ->
        harness.seedSynced(message("m1", "a"))

        applier(harness).apply(MessagePinChanged("m1", "c1", pinned = true), viewerId = "me")

        assertThat(files.purged).isEmpty()
    }

    @Test
    fun `my own deletion keeps the files until the server confirms it`() = runHarnessTest { harness ->
        harness.seedSynced(message("m1", "a"))
        val writer = writer(harness)

        writer.deleteOptimistic("m1")
        assertThat(files.purged).isEmpty()

        writer.markDeleted("m1", "2026-06-01T11:00:00Z")
        assertThat(files.purged).containsExactly(setOf(url("a")))
    }

    @Test
    fun `a deletion that lands after its account closed erases the files of nobody`() = runHarnessTest { harness ->
        harness.seedSynced(message("m1", "a"))
        val owner = object : OutboxOwnerSource {
            var id: String? = "A"
            override fun currentOwnerId() = id
        }
        val fence = AccountFence(owner, SessionTransitionFlags())
        val ticket = fence.ticket()
        owner.id = "B"
        val updater = CachedMessageUpdater(harness.database, harness.database.messageDao(), fence)

        withAccountTicket(ticket) {
            applier(harness, updater).apply(MessageRemoved("m1", "c1", "2026-06-01T11:00:00Z"), viewerId = "A")
        }

        assertThat(files.purged).isEmpty()
    }

    @Test
    fun `a message deleted while the app was closed takes its files when the page no longer serves it`() = runHarnessTest { harness ->
        val older = message("m1", "a", at = "2026-06-01T10:00:00Z")
        val newer = message("m3", "c", at = "2026-06-01T10:02:00Z")
        listOf(older, message("m2", "b", at = "2026-06-01T10:01:00Z"), newer).forEach { harness.seedSynced(it) }

        MessageCacheSource(
            "c1", harness.database, harness.database.messageDao(), harness.database.syncMetaDao(), serving(older, newer), harness.clock,
            flowOf(HistoryWindow.Recent(50)), files = files,
        ).revalidate()

        assertThat(harness.database.messageDao().find("m2")).isNull()
        assertThat(files.purged).containsExactly(setOf(url("b")))
    }

    private fun serving(vararg messages: ApiMessage): MessageApi = mockk<MessageApi>().also { api ->
        coEvery { api.listConditional("c1", any()) } returns Response.success(
            ApiResponse(
                success = true,
                data = messages.toList(),
                pagination = Pagination(total = messages.size, offset = 0, limit = messages.size, hasMore = false),
            ),
        )
        coEvery { api.listAfter("c1", any(), any()) } returns
            MessagesApiResponse(success = true, data = emptyList(), cursorPagination = CursorPagination(hasMore = false))
    }
}
